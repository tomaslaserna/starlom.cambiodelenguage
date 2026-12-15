import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { readCostMonth } from "../src/lib/monthly-costs.ts";
import {
  createCostObligation,
  payCostObligation,
  readCostObligations,
  reverseCostPayment,
} from "../src/lib/cost-obligations-core.ts";
import {
  createOccasionalExpense,
  transferTreasuryFunds,
  createTreasuryAccount,
  updateTreasuryAccount,
  instrumentObligationWithEcheq,
  recordTreasuryMovement,
  clearOutgoingEcheq,
  correctOutgoingEcheqDebit,
  returnObligationEcheq,
  payProjectedObligation,
} from "../src/lib/administration-daily-core.ts";

const actor = "11111111-1111-4111-8111-111111111111";
const date = "2026-11-24";
const directory = new URL("../../../supabase/migrations/", import.meta.url);
const expense = () => ({
  requestId: crypto.randomUUID(),
  date,
  concept: "Reparación",
  detail: "Cambio de rodamiento",
  grossCents: 12100,
  vatRate: 21,
  vatRecoverable: true,
  settlementMode: "paid",
  accountId: "1",
});
async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(obligationFixtureSql);
  for (const suffix of [
    "harden_node_runtime_tenant_isolation",
    "outgoing_echeqs",
    "monthly_cost_obligations",
    "administration_payment_lifecycle",
    "administration_daily_workspace",
    "administration_treasury_account_metadata",
  ]) {
    const filename = readdirSync(directory).find((f) => f.endsWith("_" + suffix + ".sql"));
    assert.ok(filename, suffix);
    await db.exec(readFileSync(new URL(filename, directory), "utf8"));
  }
  await db.exec("SET ROLE starlim_app");
  await db.query("SELECT set_config('app.current_empresa_id','1',false)");
  return db;
}
async function rows(db, sql, params) {
  return (await db.query(sql, params)).rows;
}
async function costs(db) {
  return (await rows(db, "SELECT state FROM admin_monthly_cost_ledger"))[0].state;
}

test("paid expenses recognize net, keep gross cash and roll back every write until a negative balance is confirmed", async (t) => {
  const db = await setup(t);
  const input = expense();
  const save = (changes) =>
    db.transaction((tx) => createOccasionalExpense(tx, 1, actor, { ...input, ...changes }, date));
  await assert.rejects(save({}), /saldo/i);
  assert.equal((await costs(db)).revision, 0);
  await assert.rejects(save({ accountId: "2", allowNegativeConfirmed: true }), /cuenta/i);
  const confirmed = { allowNegativeConfirmed: true };
  const first = await save(confirmed);
  assert.deepEqual(await save(confirmed), first);
  await assert.rejects(save({ ...confirmed, detail: "Otro trabajo" }), /reintento/i);
  const cost = readCostMonth(await costs(db), "2026-11").rows.find((c) => c.id === first.costId);
  assert.equal(cost.totalCents, 10000);
  assert.deepEqual(
    await rows(
      db,
      "SELECT gross_cents::int, net_cents::int, vat_cents::int, created_by FROM admin_occasional_expenses",
    ),
    [{ gross_cents: 12100, net_cents: 10000, vat_cents: 2100, created_by: actor }],
  );
  assert.deepEqual(
    await rows(db, "SELECT amount, direction FROM admin_treasury_movements WHERE id=$1", [first.movementId]),
    [{ amount: "121.00", direction: "outflow" }],
  );
  assert.equal((await rows(db, "SELECT id FROM admin_cost_obligations")).length, 0);
  await assert.rejects(
    db.transaction((tx) =>
      createCostObligation(
        tx,
        1,
        actor,
        { costId: first.costId, month: "2026-11", dueDate: date, expectedRevision: 1 },
        date,
      ),
    ),
    /ocasional/i,
  );
  await save({ ...confirmed, requestId: crypto.randomUUID() });
  assert.equal((await costs(db)).revision, 2);
});

test("pending expense records gross debt, no cash, and partial payment leaves Results intact", async (t) => {
  const db = await setup(t);
  for (const [vatRecoverable, recognized] of [
    [true, 10000],
    [false, 12100],
  ]) {
    const input = expense();
    delete input.accountId;
    const command = { ...input, settlementMode: "pending", dueDate: "2026-11-28", vatRecoverable };
    const save = () => db.transaction((tx) => createOccasionalExpense(tx, 1, actor, command, date));
    const result = await save();
    assert.deepEqual(await save(), result);
    const state = await costs(db);
    assert.equal(
      readCostMonth(state, "2026-11").rows.find((c) => c.id === result.costId).totalCents,
      recognized,
    );
    assert.equal(readCostMonth(state, "2026-12").rows.find((c) => c.id === result.costId).totalCents, 0);
    const [debt] = await rows(
      db,
      "SELECT amount_cents::int,source_total_cents::int FROM admin_cost_obligations WHERE id=$1",
      [result.obligationId],
    );
    assert.deepEqual(debt, { amount_cents: 12100, source_total_cents: recognized });
    const payment = {
      obligationId: result.obligationId,
      requestId: crypto.randomUUID(),
      date,
      accountId: "1",
      amountCents: 4100,
      expectedPaidCents: 0,
    };
    const pay = (more) =>
      db.transaction((tx) => payCostObligation(tx, 1, actor, { ...payment, ...more }, date));
    await assert.rejects(pay({}), /saldo/i);
    await pay({ allowNegativeConfirmed: true });
    await pay({ allowNegativeConfirmed: true });
    assert.equal(
      (await readCostObligations(db, 1)).find((o) => o.id === result.obligationId).balanceCents,
      8000,
    );
    assert.deepEqual(await costs(db), state);
  }
  assert.equal((await rows(db, "SELECT id FROM admin_treasury_movements")).length, 3);
});

test("transfers preserve consolidated cash, reconcile the source balance, and replay once", async (t) => {
  const db = await setup(t);
  await db.exec(
    "INSERT INTO admin_treasury_reconciliations(empresa_id,account_id,statement_date,statement_balance,reconciled_at) VALUES(1,1,'2026-11-23',100,'2026-11-23')",
  );
  const input = {
    requestId: crypto.randomUUID(),
    fromAccountId: "1",
    toAccountId: "4",
    date,
    amountCents: 5001,
    concept: "Caja chica",
  };
  const transfer = (changes) =>
    db.transaction((tx) => transferTreasuryFunds(tx, 1, actor, { ...input, ...changes }));
  await assert.rejects(transfer({}), /saldo/i);
  await assert.rejects(transfer({ allowNegativeConfirmed: "false" }), /saldo|confirm/i);
  await assert.rejects(transfer({ toAccountId: "2", allowNegativeConfirmed: true }), /cuenta/i);
  const first = await transfer({ allowNegativeConfirmed: true });
  assert.deepEqual(await transfer({ allowNegativeConfirmed: true }), first);
  await assert.rejects(transfer({ amountCents: 5002, allowNegativeConfirmed: true }), /reintento/i);
  assert.deepEqual(
    await rows(
      db,
      "SELECT account_id::text,direction,amount,reference FROM admin_treasury_movements WHERE id<>10 ORDER BY id",
    ),
    [
      { account_id: "1", direction: "outflow", amount: "50.01", reference: input.requestId },
      { account_id: "4", direction: "inflow", amount: "50.01", reference: input.requestId },
    ],
  );
});

test("backdated debit checks today's balance as well as funds on the booking date", async t => {
  const db = await setup(t);
  await db.exec(`INSERT INTO admin_treasury_movements(empresa_id,account_id,movement_date,direction,amount,concept)
    VALUES(1,1,'2026-11-20','inflow',100,'Ingreso inicial')`);
  const command = {requestId:crypto.randomUUID(),fromAccountId:"1",toAccountId:"4",date:"2026-11-22",amountCents:5001};
  const save = changes => db.transaction(tx => transferTreasuryFunds(tx,1,actor,{...command,...changes}));
  await assert.rejects(save({}),/saldo/i);
  const exact = await save({amountCents:5000});
  assert.ok(exact.outflowId);
  await assert.rejects(save({requestId:crypto.randomUUID(),amountCents:1}),/saldo/i);
});

test("manual movement debits require confirmation and retry once", async (t) => {
  const db = await setup(t);
  const request = {
    requestId: crypto.randomUUID(),
    accountId: "1",
    direction: "outflow",
    date,
    amountCents: 120,
    concept: "Viáticos",
    notes: "Peaje",
  };
  const save = (more) =>
    db.transaction((tx) => recordTreasuryMovement(tx, 1, actor, { ...request, ...more }));
  await assert.rejects(save({}), /saldo/i);
  const first = await save({ allowNegativeConfirmed: true });
  assert.deepEqual(await save({ allowNegativeConfirmed: true }), first);
  assert.deepEqual(
    await rows(db, "SELECT amount,source_type FROM admin_treasury_movements WHERE id=$1", [first.id]),
    [{ amount: "1.20", source_type: "manual" }],
  );
});

test("manual treasury movements reject future dates before changing balances", async (t) => {
  const db = await setup(t);
  const request = {
    requestId: crypto.randomUUID(),
    accountId: "1",
    date: "2099-01-01",
    direction: "outflow",
    amountCents: 120,
    concept: "Compromiso futuro",
    notes: "Debe registrarse como obligación",
    allowNegativeConfirmed: true,
  };
  await assert.rejects(
    db.transaction((tx) => recordTreasuryMovement(tx, 1, actor, request)),
    /fecha del movimiento no puede ser futura/i,
  );
  assert.equal(
    (await rows(db, "SELECT id FROM admin_treasury_movements WHERE source_id=$1", [request.requestId])).length,
    0,
  );
});

test("projected tax payments are partial, concurrent, idempotent and close the source once", async (t) => {
  const db = await setup(t);
  await db.exec(`RESET ROLE;
    CREATE TABLE admin_obligaciones_fiscales(id bigserial PRIMARY KEY,empresa_id bigint NOT NULL,impuesto text NOT NULL,
      periodo date NOT NULL,vencimiento date NOT NULL,monto_estimado numeric(14,2) NOT NULL,estado text NOT NULL);
    CREATE TABLE costos_operativos(id bigserial PRIMARY KEY,empresa_id bigint NOT NULL,concepto text NOT NULL,fecha date NOT NULL,
      monto numeric(14,2) NOT NULL,categoria text NOT NULL,active boolean NOT NULL DEFAULT true);
    INSERT INTO admin_obligaciones_fiscales(id,empresa_id,impuesto,periodo,vencimiento,monto_estimado,estado)
      VALUES(12,1,'IVA','2026-11-01','2026-11-24',100,'pendiente');
    GRANT SELECT,UPDATE ON admin_obligaciones_fiscales TO starlim_app;
    GRANT SELECT ON costos_operativos TO starlim_app;
    SET ROLE starlim_app; SELECT set_config('app.current_empresa_id','1',false);`);
  const base = { source: "impuesto", sourceId: "12", requestId: crypto.randomUUID(), accountId: "1", date,
    amountCents: 4000, expectedPaidCents: 0, allowNegativeConfirmed: true, reference: "Primer pago" };
  const save = (changes = {}) => db.transaction((tx) => payProjectedObligation(tx, 1, actor, { ...base, ...changes }, date));
  const first = await save();
  assert.deepEqual(await save(), first);
  await assert.rejects(save({ requestId: crypto.randomUUID(), expectedPaidCents: 0 }), /pendiente cambió/i);
  const second = await save({ requestId: crypto.randomUUID(), expectedPaidCents: 4000, amountCents: 6000 });
  assert.equal(second.paidCents, 10000);
  assert.equal((await rows(db, "SELECT estado FROM admin_obligaciones_fiscales WHERE id=12"))[0].estado, "pagado");
  assert.deepEqual(await rows(db, "SELECT amount,source_type FROM admin_treasury_movements WHERE source_type='impuesto_payment' ORDER BY id"), [
    { amount: "40.00", source_type: "impuesto_payment" }, { amount: "60.00", source_type: "impuesto_payment" },
  ]);
});

test("projected service payments reject arbitrary, salary and cross-company operating costs", async (t) => {
  const db = await setup(t);
  await db.exec(`RESET ROLE;
    CREATE TABLE costos_operativos(id bigserial PRIMARY KEY,empresa_id bigint NOT NULL,concepto text NOT NULL,fecha date NOT NULL,
      monto numeric(14,2) NOT NULL,categoria text NOT NULL,active boolean NOT NULL DEFAULT true);
    INSERT INTO costos_operativos(id,empresa_id,concepto,fecha,monto,categoria,active) VALUES
      (13,1,'Internet principal','2026-11-24',80,'servicio',true),
      (14,1,'Papelería administrativa','2026-11-24',90,'oficina',true),
      (15,1,'Sueldo Juan','2026-11-24',100,'servicio',true),
      (16,2,'Internet de otra empresa','2026-11-24',110,'servicio',true),
      (17,1,'Internet histórico','2026-10-24',120,'servicio',true);
    GRANT SELECT ON costos_operativos TO starlim_app;
    SET ROLE starlim_app; SELECT set_config('app.current_empresa_id','1',false);`);
  const base = { source: "servicio", requestId: crypto.randomUUID(), accountId: "1", date,
    amountCents: 1000, expectedPaidCents: 0, allowNegativeConfirmed: true, reference: "Pago parcial" };
  const save = (sourceId, changes = {}) => db.transaction((tx) => payProjectedObligation(tx, 1, actor, {
    ...base, sourceId, requestId: crypto.randomUUID(), ...changes,
  }, date));

  await assert.rejects(save("14"), /obligación no encontrada/i);
  await assert.rejects(save("15"), /obligación no encontrada/i);
  await assert.rejects(save("16"), /obligación no encontrada/i);
  await assert.rejects(save("17"), /obligación no encontrada/i);
  assert.equal((await rows(db, "SELECT id FROM admin_treasury_movements WHERE source_type='servicio_payment'")).length, 0);

  const valid = await save("13");
  assert.equal(valid.paidCents, 1000);
  assert.equal((await rows(db, "SELECT id FROM admin_treasury_movements WHERE source_type='servicio_payment'")).length, 1);
});

test("account requests persist institution and editable metadata without changing its balance or rewriting history", async (t) => {
  const db = await setup(t);
  const input = {
    requestId: crypto.randomUUID(),
    name: "Cuenta operativa",
    institution: "Banco Uno",
    accountType: "bank",
    currency: "ARS",
  };
  const create = () => db.transaction((tx) => createTreasuryAccount(tx, 1, actor, input));
  const first = await create();
  assert.deepEqual(await create(), first);
  const change = {
    ...input,
    requestId: crypto.randomUUID(),
    accountId: first.id,
    institution: "Banco Dos",
    name: "Cuenta 2",
  };
  const edit = (more) => db.transaction((tx) => updateTreasuryAccount(tx, 1, actor, { ...change, ...more }));
  await edit({});
  await edit({});
  assert.equal(
    (await rows(db, "SELECT institution FROM admin_treasury_accounts WHERE id=$1", [first.id]))[0]
      .institution,
    "Banco Dos",
  );
  assert.equal(
    (await rows(db, "SELECT institution FROM admin_treasury_accounts WHERE id=1"))[0].institution,
    "",
  );
  await assert.rejects(edit({ requestId: crypto.randomUUID(), accountId: "2" }), /cuenta/i);
  await assert.rejects(edit({ requestId: crypto.randomUUID(), accountId: "1", currency: "USD" }), /moneda/i);
  assert.equal((await rows(db, "SELECT * FROM admin_treasury_movements")).length, 1);
  assert.equal((await rows(db, "SELECT * FROM audit_log WHERE actor_id=$1", [actor])).length, 2);
});

test("E-cheq replaces only the unpaid balance, blocks direct payment and reversal, survives clearing, and keeps both histories", async (t) => {
  const db = await setup(t);
  const debt = await db.transaction((tx) =>
    createCostObligation(
      tx,
      1,
      actor,
      { costId: "expense:rent", month: "2026-11", dueDate: date, expectedRevision: 0 },
      date,
    ),
  );
  const payment = {
    obligationId: debt.id,
    requestId: crypto.randomUUID(),
    accountId: "1",
    date,
    amountCents: 10000,
    expectedPaidCents: 0,
    allowNegativeConfirmed: true,
  };
  await db.transaction((tx) => payCostObligation(tx, 1, actor, payment, date));
  const input = {
    requestId: crypto.randomUUID(),
    obligationId: debt.id,
    accountId: "1",
    chequeNumber: "000012",
    beneficiary: "Proveedor",
    dueDate: "2026-11-28",
    expectedPaidCents: 10000,
  };
  const issue = (changes) =>
    db.transaction((tx) => instrumentObligationWithEcheq(tx, 1, actor, { ...input, ...changes }, date));
  await assert.rejects(issue({ accountId: "2" }), /cuenta/i);
  await assert.rejects(issue({ accountId: "3" }), /cuenta/i);
  const first = await issue({});
  assert.deepEqual(await issue({}), first);
  await assert.rejects(issue({ requestId: crypto.randomUUID(), chequeNumber: "000013" }), /instrument|cheq/i);
  assert.deepEqual(await rows(db, "SELECT amount,source_id FROM admin_outgoing_echeqs"), [
    { amount: "799900.00", source_id: debt.id },
  ]);
  assert.equal((await rows(db, "SELECT * FROM admin_treasury_movements")).length, 2);
  const checkBlocked = () =>
    db.transaction((tx) =>
      payCostObligation(
        tx,
        1,
        actor,
        { ...payment, requestId: crypto.randomUUID(), expectedPaidCents: 10000 },
        date,
      ),
    );
  await assert.rejects(checkBlocked(), /cheq/i);
  const [p] = await rows(db, "SELECT id FROM admin_cost_obligation_payments");
  await assert.rejects(
    db.transaction((tx) =>
      reverseCostPayment(tx, 1, actor, { paymentId: p.id, date, reason: "Error en pago parcial" }, date),
    ),
    /cheq/i,
  );
  assert.equal((await readCostObligations(db, 1))[0].balanceCents, 0);
  const clear = (changes) =>
    db.transaction((tx) =>
      clearOutgoingEcheq(tx, 1, actor, { echeqId: first.id, settlementDate: date, ...changes }, date),
    );
  await db.exec("UPDATE admin_treasury_accounts SET active=false WHERE empresa_id=1 AND id=1");
  await assert.rejects(clear({}), /saldo/i);
  await clear({ allowNegativeConfirmed: true });
  await clear({ allowNegativeConfirmed: true });
  assert.equal(
    (await rows(db, "SELECT id FROM admin_treasury_movements WHERE source_type='outgoing_echeq_clearing'"))
      .length,
    1,
  );
  await assert.rejects(checkBlocked(), /cheq/i);
  assert.equal((await readCostObligations(db, 1))[0].balanceCents, 0);
});


test("salary E-cheq clearing requires salary authorization and explicit early confirmation", async (t) => {
  const db = await setup(t);
  const obligation = await db.transaction((tx) => createCostObligation(tx, 1, actor, {
    costId: "salary:9", month: "2026-11", dueDate: "2026-12-01", expectedRevision: 0,
    salaryConfirmed: true, payableCents: 80000000,
  }, date));
  const instrument = await db.transaction((tx) => instrumentObligationWithEcheq(tx, 1, actor, {
    requestId: crypto.randomUUID(), obligationId: obligation.id, accountId: "1",
    chequeNumber: "000013", beneficiary: "Empleado", dueDate: date, expectedPaidCents: 0,
  }, date));
  const clear = (earlyPaymentConfirmed, canWriteSalaries) => db.transaction((tx) => clearOutgoingEcheq(tx, 1, actor, {
    echeqId: instrument.id, settlementDate: date, earlyPaymentConfirmed, allowNegativeConfirmed: true,
  }, date, canWriteSalaries));
  const movements = () => rows(db, "SELECT id FROM admin_treasury_movements WHERE source_type='outgoing_echeq_clearing'");
  await assert.rejects(db.transaction(tx => returnObligationEcheq(tx, 1, actor, {
    requestId: crypto.randomUUID(), echeqId: instrument.id, status: "cancelled", reason: "Cancelación inválida",
  }, date)), /permiso/i);

  await assert.rejects(clear(true), /permiso/i);
  await assert.rejects(clear(false, true), /pago anticipado/i);
  assert.deepEqual(await movements(), []);
  const approved = await clear(true, true);
  assert.deepEqual(await clear(true, true), approved);
  assert.equal((await movements()).length, 1);
  const correction = { requestId: crypto.randomUUID(), echeqId: instrument.id, movementId: String((await movements())[0].id), date, reason: "Error de banco" };
  const correct = canWrite => db.transaction(tx => correctOutgoingEcheqDebit(tx, 1, actor, correction, date, canWrite));
  await assert.rejects(correct(false), /permiso/i);
  assert.deepEqual(await correct(true), await correct(true));
});
