import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { cancelCostObligation, readCostObligations } from "../src/lib/cost-obligations-core.ts";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { confirmSalaryObligation } from "../src/lib/salary-obligations.ts";

const actor = "11111111-1111-4111-8111-111111111111";
const today = "2026-11-24";
const confirmation = {
  salaryCostId: "salary:9",
  period: "2026-11",
  amountCents: 80000000,
  expectedBaseCents: 80000000,
  note: "",
  requestId: "22222222-2222-4222-8222-222222222222",
};
const payment = { accountId: "1", date: today, amountCents: 80000000 };

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(obligationFixtureSql);
  for (const migration of [
    "20261124195400_monthly_cost_obligations",
    "20261125164631_administration_payment_lifecycle",
    "20261016130345_outgoing_echeqs",
    "20261214152010_administration_daily_workspace",
  ]) {
    await db.exec(readFileSync(new URL(`../../../supabase/migrations/${migration}.sql`, import.meta.url), "utf8"));
  }
  await db.exec(`INSERT INTO admin_treasury_movements
    (empresa_id,account_id,movement_date,direction,amount,concept)
    VALUES (1,1,'2026-11-01','inflow',900000,'Saldo para sueldos')`);
  return db;
}

function confirm(db, changes = {}, asOf = today) {
  return db.transaction((tx) => confirmSalaryObligation(tx, 1, actor, { ...confirmation, ...changes }, asOf));
}

async function outflows(db) {
  return (await db.query(`SELECT account_id::text, amount::text, movement_date::text
    FROM admin_treasury_movements WHERE empresa_id=1 AND source_type='monthly_cost_payment'`)).rows;
}

test("confirming the estimate records the earned period and base without a treasury movement", async (t) => {
  const db = await setup(t);
  const before = (await db.query("SELECT state FROM admin_monthly_cost_ledger")).rows;
  const result = await confirm(db);

  assert.deepEqual(result, { obligationId: result.obligationId, paidCents: 0 });
  assert.deepEqual((await db.query(`SELECT id, cost_id, month, amount_cents::text, due_date::text, created_by
    FROM admin_cost_obligations`)).rows, [{
    id: result.obligationId, cost_id: "salary:9", month: "2026-11",
    amount_cents: "80000000", due_date: "2026-12-01", created_by: actor,
  }]);
  assert.deepEqual(await outflows(db), []);
  assert.deepEqual((await db.query("SELECT state FROM admin_monthly_cost_ledger")).rows, before);
});

test("confirming and paying debits the full confirmed salary exactly once", async (t) => {
  const db = await setup(t);
  const result = await confirm(db, { payment, earlyPaymentConfirmed: true });

  assert.equal(result.paidCents, 80000000);
  const [obligation] = await readCostObligations(db, 1);
  assert.deepEqual([obligation.id, obligation.paidCents, obligation.balanceCents], [result.obligationId, 80000000, 0]);
  assert.deepEqual(await outflows(db), [{ account_id: "1", amount: "800000.00", movement_date: today }]);
});

test("a confirmed variance with a partial payment leaves the unpaid salary outstanding", async (t) => {
  const db = await setup(t);
  await confirm(db, {
    amountCents: 75000000, note: "  Descuento de liquidación  ",
    payment: { ...payment, amountCents: 30000000 }, earlyPaymentConfirmed: true,
  });

  const [obligation] = await readCostObligations(db, 1);
  assert.deepEqual([obligation.amountCents, obligation.paidCents, obligation.balanceCents], [75000000, 30000000, 45000000]);
  assert.deepEqual((await db.query("SELECT salary_note FROM admin_cost_obligations")).rows, [
    { salary_note: "Descuento de liquidación" },
  ]);
});

test("retries return the original result and reject changed request data", async (t) => {
  const db = await setup(t);
  const changes = { payment: { ...payment, amountCents: 30000000 }, earlyPaymentConfirmed: true };
  const [original, retry] = await Promise.all([confirm(db, changes), confirm(db, changes)]);

  assert.deepEqual(retry, original);
  assert.equal((await readCostObligations(db, 1)).length, 1);
  assert.equal((await outflows(db)).length, 1);
  await assert.rejects(confirm(db, { ...changes, payment: { ...changes.payment, amountCents: 20000000 } }), /reintento.*diferentes/i);
  await assert.rejects(confirm(db, { ...changes, requestId: "33333333-3333-4333-8333-333333333333" }), /ya.*confirmado/i);
});

test("replaying a confirm-only request after cancellation does not recreate debt", async (t) => {
  const db = await setup(t);
  const original = await confirm(db);
  await db.transaction((tx) => cancelCostObligation(tx, 1, actor, { obligationId: original.obligationId, reason: "Corregir liquidación" }, today));

  assert.deepEqual(await confirm(db), original);
  const rows = await readCostObligations(db, 1);
  assert.deepEqual(rows.map((row) => [row.id, row.cancelled]), [[original.obligationId, true]]);
});

test("a changed salary base must be reviewed before confirming", async (t) => {
  const db = await setup(t);
  await db.exec(`UPDATE admin_monthly_cost_ledger
    SET state=jsonb_set(state, '{costs,0,versions,0,amountCents}', '81000000') WHERE empresa_id=1`);

  await assert.rejects(confirm(db), /estimaci[oó]n.*cambi[oó]/i);
  assert.deepEqual(await readCostObligations(db, 1), []);
});

test("the variance note is required when confirming a different amount", async (t) => {
  const db = await setup(t);

  await assert.rejects(confirm(db, { amountCents: 75000000, note: "   " }), /motivo.*diferencia/i);
  assert.deepEqual(await readCostObligations(db, 1), []);
});

test("paying before the end of the earned period requires explicit confirmation", async (t) => {
  const db = await setup(t);

  await assert.rejects(confirm(db, { payment }), /confirm.*anticipado/i);
  assert.deepEqual(await readCostObligations(db, 1), []);
  const result = await confirm(db, { payment: { ...payment, date: "2026-11-30" } }, "2026-11-30");
  assert.equal(result.paidCents, 80000000);
});

test("a same-company USD account cannot pay a salary in pesos", async (t) => {
  const db = await setup(t);
  await db.exec("UPDATE admin_treasury_accounts SET currency='USD' WHERE id=1");

  await assert.rejects(confirm(db, { payment, earlyPaymentConfirmed: true }), /cuenta.*pesos/i);
  assert.deepEqual(await readCostObligations(db, 1), []);
  assert.deepEqual(await outflows(db), []);
});

test("an overdraft warning rolls back confirmation and the authorized retry can pay", async (t) => {
  const db = await setup(t);
  const changes = { payment: { ...payment, accountId: "4" }, earlyPaymentConfirmed: true };

  await assert.rejects(confirm(db, changes), /saldo insuficiente/i);
  assert.deepEqual(await readCostObligations(db, 1), []);
  assert.deepEqual(await outflows(db), []);
  const authorized = { ...changes, payment: { ...changes.payment, allowNegativeConfirmed: true } };
  const result = await confirm(db, authorized);
  assert.deepEqual(await confirm(db, changes), result);
  assert.equal(result.paidCents, 80000000);
  assert.equal((await outflows(db)).length, 1);
});


test("an explicitly documented amount above base is recorded without adding provisions", async (t) => {
  const db = await setup(t);
  await confirm(db, { amountCents: 81000000, note: "Ajuste revisado en la liquidación" });

  const [obligation] = await readCostObligations(db, 1);
  assert.equal(obligation.amountCents, 81000000);
});
