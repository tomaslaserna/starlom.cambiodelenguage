import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  createContract, readContracts, reviseContract, cancelContract, materializeDueContractInstallments,
  activateContract, runDailyContractMaterialization, missingContractInstallments,
} from "../src/lib/administration-contracts.ts";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { supplierFixtureSql } from "../src/lib/supplier-payments-fixture.ts";
import { payCostObligation, reverseCostPayment } from "../src/lib/cost-obligations-core.ts";
import { clearOutgoingEcheq, instrumentObligationWithEcheq } from "../src/lib/administration-daily-core.ts";

const db = new PGlite();
const actor = "11111111-1111-4111-8111-111111111111";
const today = "2027-01-01";
const migrations = new URL("../../../supabase/migrations/", import.meta.url);
const loan = {
  name: "Préstamo", kind: "loan", treatment: "debt_amortization", resultCategory: "Financieros",
  startDate: "2026-12-01", firstDueDate: "2027-01-31", dueDay: 31, installmentCount: 6,
  nextUnpaidNumber: 1, amountCents: 12000, principalCents: 9000, interestCents: 3000, currency: "ARS",
  notes: "Préstamo para equipamiento",
};

before(async () => {
  await db.exec(obligationFixtureSql);
  await db.exec(supplierFixtureSql);
  const files = readdirSync(migrations);
  for (const suffix of [
    "outgoing_echeqs", "monthly_cost_obligations", "administration_payment_lifecycle",
    "administration_daily_workspace", "administration_contracts_supplier_echeqs",
    "contract_installment_corrections",
  ]) {
    const name = files.find(file => file.endsWith("_" + suffix + ".sql"));
    assert.ok(name, suffix);
    await db.exec(readFileSync(new URL(name, migrations), "utf8"));
  }
  await db.exec(`GRANT SELECT, INSERT ON audit_log TO starlim_app;
    GRANT SELECT, UPDATE ON admin_monthly_cost_ledger TO starlim_app;
    GRANT SELECT ON admin_finance_monthly_closures TO starlim_app;
    SELECT set_config('app.current_empresa_id','1',false);
    INSERT INTO admin_treasury_movements(empresa_id,account_id,movement_date,direction,amount,concept)
    VALUES(1,1,'2026-11-01','inflow',100000,'Saldo inicial');
    INSERT INTO admin_treasury_accounts(id,empresa_id,name,account_type,currency)
    VALUES(5,1,'Banco USD','bank','USD');
    INSERT INTO admin_treasury_movements(empresa_id,account_id,movement_date,direction,amount,concept)
    VALUES(1,5,'2026-11-01','inflow',1000,'Saldo USD')`);
});
after(() => db.close());
beforeEach(() => db.exec(`TRUNCATE admin_contracts, admin_cost_obligations, audit_log,
  admin_finance_monthly_closures CASCADE`));

const create = (changes = {}) => db.transaction(tx =>
  createContract(tx, 1, actor, { requestId: crypto.randomUUID(), ...loan, ...changes }));
const materialize = (asOf = today) => db.transaction(tx => materializeDueContractInstallments(tx, 1, actor, asOf));
const read = async () => (await readContracts(db, 1))[0];

test("draft activation validates the first unpaid installment, retries once, and the scheduled job respects the tenant and close preflight", async () => {
  const { contractId } = await create({ status: "draft", nextUnpaidNumber: 2 });
  const activation = { requestId: crypto.randomUUID(), contractId, nextUnpaidNumber: 2 };
  const activate = (patch = {}) => db.transaction(tx => activateContract(tx, 1, actor, { ...activation, ...patch }));
  await assert.rejects(activate({ nextUnpaidNumber: 1 }), /impaga/);
  assert.equal((await materialize("2027-02-28")).created, 0);
  await db.exec("INSERT INTO admin_finance_monthly_closures(empresa_id,month,status) VALUES(1,'2027-02-01','closed')");
  await assert.rejects(activate(), /cerrado/);
  await db.exec("TRUNCATE admin_finance_monthly_closures");
  assert.deepEqual(await activate(), await activate());
  assert.equal(await missingContractInstallments(db, 1, "2027-01"), 0);
  assert.equal(await missingContractInstallments(db, 1, "2027-02"), 1);
  assert.equal(await missingContractInstallments(db, 2, "2027-02"), 0);
  const run = () => db.transaction(tx => runDailyContractMaterialization(tx, 1, actor, "2027-02-01"));
  assert.equal((await run()).created, 1);
  assert.equal((await run()).created, 0);
  assert.equal(await missingContractInstallments(db, 1, "2027-02"), 0);
  assert.deepEqual((await db.query("SELECT installment_number FROM admin_contract_installments")).rows, [{ installment_number: 2 }]);
  const receipts = await db.query("SELECT action,actor_id FROM audit_log WHERE action LIKE 'administration.daily.contract-%' ORDER BY action");
  assert.deepEqual(receipts.rows.map(row => row.action), ["administration.daily.contract-activate", "administration.daily.contract-create", "administration.daily.contract-materialize"]);
  assert.ok(receipts.rows.every(row => row.actor_id === actor));
});
const revise = (contractId, changes = {}) => db.transaction(tx => reviseContract(tx, 1, actor, {
  requestId: crypto.randomUUID(), contractId, effectiveInstallmentNumber: 1, amountCents: 10000,
  principalCents: 9000, interestCents: 1000, currency: "ARS", reason: "Corrección manual", ...changes,
}, today));
const pay = (obligationId, amountCents, expectedPaidCents = 0) => db.transaction(tx =>
  payCostObligation(tx, 1, actor, {
    obligationId, requestId: crypto.randomUUID(), accountId: "1", date: today, amountCents, expectedPaidCents,
  }, today));

test("create retries preserve a single company-scoped schedule and validate account currency and loan terms", async () => {
  const requestId = crypto.randomUUID();
  const result = await create({ requestId, plannedAccountId: "1", counterparty: "Banco" });
  assert.deepEqual(await create({ requestId, plannedAccountId: "1", counterparty: "Banco" }), result);
  await assert.rejects(create({ requestId, name: "Otro" }), /reintento/i);
  await assert.rejects(create({ currency: "USD", plannedAccountId: "1" }));
  await assert.rejects(create({ treatment: "expense" }));
  await assert.rejects(create({ principalCents: 8999 }));
  for (const number of [undefined, 0, -1, 1.5, 7]) await assert.rejects(create({ nextUnpaidNumber: number }));
  await assert.rejects(create({ startDate: "2027-02-01" }));
  assert.deepEqual(await readContracts(db, 2), []);
  const rows = await readContracts(db, 1);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.deepEqual([row.id, row.name, row.plannedAccountId, row.counterparty, row.status, row.schedule.length],
    [result.contractId, "Préstamo", "1", "Banco", "active", 6]);
  assert.equal(row.schedule[0].obligationId, null);
  assert.equal(row.schedule[5].dueDate, "2027-06-30");
});

test("contract creation requires notes after trimming whitespace", async () => {
  for (const notes of [undefined, "", " \t\n "]) {
    await assert.rejects(create({ notes }), (error) => error.issues?.some((issue) => issue.path[0] === "notes"),
      `Notes value: ${JSON.stringify(notes)}`);
  }
  assert.deepEqual(await readContracts(db, 1), []);
  await create({ notes: "  Cuotas acordadas con el banco  " });
  assert.equal((await read()).notes, "Cuotas acordadas con el banco");
});

test("concurrent retries include day 30 once, exclude day 31, and never create treasury outflows", async () => {
  const { contractId } = await create();
  await create({ status: "draft" });
  assert.deepEqual(await materialize("2026-12-31"), { created: 0, existing: 0 });
  const results = await Promise.all([materialize(), materialize()]);
  assert.deepEqual(results.sort((a, b) => a.created - b.created), [
    { created: 0, existing: 1 }, { created: 1, existing: 0 },
  ]);
  assert.deepEqual((await db.query(`SELECT i.contract_id, i.installment_number, o.month, o.due_date::text,
      o.amount_cents::int, i.principal_cents::int, i.interest_cents::int, i.treatment, i.currency
    FROM admin_contract_installments i FULL JOIN admin_cost_obligations o ON o.id=i.obligation_id`)).rows, [{
    contract_id: contractId, installment_number: 1, month: "2027-01", due_date: "2027-01-31",
    amount_cents: 12000, principal_cents: 9000, interest_cents: 3000, treatment: "debt_amortization", currency: "ARS",
  }]);
  assert.deepEqual((await db.query("SELECT id FROM admin_treasury_movements WHERE source_type <> 'manual'")).rows, []);
});

test("backdated contracts catch up from the declared unpaid number only, preserving treatment and currency", async () => {
  for (const treatment of ["expense", "financial_only"]) {
    await create({ kind: "rental", treatment, nextUnpaidNumber: 3, installmentCount: null,
      endDate: "2027-04-30", currency: "USD", principalCents: undefined, interestCents: undefined });
  }
  assert.deepEqual(await materialize("2027-04-01"), { created: 4, existing: 0 });
  assert.deepEqual((await db.query(`SELECT installment_number, treatment, currency FROM admin_contract_installments
    ORDER BY treatment, installment_number`)).rows, [
    { installment_number: 3, treatment: "expense", currency: "USD" },
    { installment_number: 4, treatment: "expense", currency: "USD" },
    { installment_number: 3, treatment: "financial_only", currency: "USD" },
    { installment_number: 4, treatment: "financial_only", currency: "USD" },
  ]);
});

test("future revisions supersede amounts from their installment without rewriting generated debt", async () => {
  const { contractId } = await create();
  await materialize();
  await assert.rejects(revise(contractId), /generada|corrección/i);
  await assert.rejects(revise(contractId, { effectiveInstallmentNumber: 2, currency: "USD" }), /moneda/i);
  await revise(contractId, { effectiveInstallmentNumber: 2 });
  const retry = { effectiveInstallmentNumber: 2, amountCents: 9000, interestCents: 0, requestId: crypto.randomUUID() };
  const result = await revise(contractId, retry);
  assert.deepEqual(await revise(contractId, retry), result);
  await materialize("2027-02-01");
  const row = await read();
  assert.equal(row.revisions.length, 2);
  assert.deepEqual(row.schedule.map(item => item.amountCents), [12000, 9000, 9000, 9000, 9000, 9000]);
  assert.equal(row.schedule[1].revisionId, result.revisionId);
  assert.deepEqual((await db.query("SELECT amount_cents::int FROM admin_cost_obligations ORDER BY month")).rows,
    [{ amount_cents: 12000 }, { amount_cents: 9000 }]);
});

test("runtime corrections audit before and after, synchronize only the chosen open debt and reject underpayment", async () => {
  const { contractId } = await create();
  await materialize();
  const [{ installmentId, obligationId }] = (await read()).schedule;
  await pay(obligationId, 9500);
  await db.exec("SET ROLE starlim_app");
  try {
    const changes = { correctionInstallmentId: installmentId, requestId: crypto.randomUUID() };
    await assert.rejects(revise(contractId, { ...changes, reason: " " }));
    await assert.rejects(revise(contractId, { ...changes, amountCents: 9000, interestCents: 0 }), /pagado/i);
    const result = await revise(contractId, changes);
    assert.deepEqual(await revise(contractId, changes), result);
    await assert.rejects(db.query("UPDATE admin_cost_obligations SET amount_cents=1"), { code: "42501" });
    const row = await read();
    assert.equal(row.revisions.length, 1);
    assert.deepEqual(row.schedule.slice(0, 2).map(i => [i.amountCents, i.interestCents]), [[10000, 1000], [12000, 3000]]);
    assert.equal(row.schedule[0].balanceCents, 500);
    assert.equal(row.schedule[0].revisionId, result.revisionId);
    assert.deepEqual((await db.query("SELECT amount_cents::int, source_total_cents::int FROM admin_cost_obligations")).rows,
      [{ amount_cents: 10000, source_total_cents: 10000 }]);
    const { rows } = await db.query(`SELECT actor_id, new_data FROM audit_log WHERE entity_table='admin_contract_installments'`);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actor_id, actor);
    assert.equal(rows[0].new_data.reason, "Corrección manual");
    assert.deepEqual(rows[0].new_data.before, { amountCents: 12000, principalCents: 9000, interestCents: 3000 });
    assert.deepEqual(rows[0].new_data.after, { amountCents: 10000, principalCents: 9000, interestCents: 1000 });
  } finally {
    await db.exec("RESET ROLE");
  }
});

test("an explicit pending correction cannot target another installment, a closed period or a cancelled or replaced row", async () => {
  const { contractId } = await create();
  await materialize("2027-02-01");
  const [first, second] = (await read()).schedule;
  const changes = { correctionInstallmentId: first.installmentId };
  await assert.rejects(revise(contractId, { correctionInstallmentId: second.installmentId }));
  await db.exec("INSERT INTO admin_finance_monthly_closures(empresa_id,month,status) VALUES(1,'2027-01-01','closed')");
  await assert.rejects(revise(contractId, changes), /cerrado/i);
  await db.exec("TRUNCATE admin_finance_monthly_closures");
  await revise(contractId, changes);
  for (const status of ["cancelled", "replaced"]) {
    await db.query("UPDATE admin_contract_installments SET status=$1 WHERE installment_number=1", [status]);
    await assert.rejects(revise(contractId, changes));
  }
  assert.equal((await read()).revisions.length, 1);
});

test("payments and live instruments block correction even before the stored installment status refreshes", async () => {
  const { contractId } = await create();
  await materialize("2027-02-01");
  const [first, second] = (await read()).schedule;
  await pay(first.obligationId, 12000);
  await db.transaction(tx => instrumentObligationWithEcheq(tx, 1, actor, {
    requestId: crypto.randomUUID(), obligationId: second.obligationId, accountId: "1", chequeNumber: "808",
    beneficiary: "Banco", dueDate: "2027-03-05", expectedPaidCents: 0,
  }, today));
  await assert.rejects(revise(contractId, { correctionInstallmentId: first.installmentId }), /pagada/i);
  await assert.rejects(revise(contractId, {
    correctionInstallmentId: second.installmentId, effectiveInstallmentNumber: 2,
  }), /instrumentada|E-cheq/i);
  assert.equal((await read()).revisions.length, 0);
  assert.deepEqual((await read()).schedule.slice(0, 2).map(i => i.status), ["paid", "instrumented"]);
});

test("cancellation suppresses future installments without cancelling any generated obligation", async () => {
  const { contractId } = await create();
  await materialize("2027-02-01");
  await pay((await read()).schedule[0].obligationId, 12000);
  const input = { requestId: crypto.randomUUID(), contractId, reason: "Rescisión anticipada" };
  const cancel = company => db.transaction(tx => cancelContract(tx, company, actor, input));
  await assert.rejects(cancel(2));
  await cancel(1);
  await cancel(1);
  assert.deepEqual(await materialize("2027-07-01"), { created: 0, existing: 0 });
  const row = await read();
  assert.deepEqual([row.status, row.cancelReason, row.cancelledBy], ["cancelled", input.reason, actor]);
  assert.deepEqual(row.schedule.map(i => [i.status, i.balanceCents]), [["paid", 0], ["pending", 12000]]);
  await assert.rejects(revise(contractId, { effectiveInstallmentNumber: 3 }));
});

test("a closed first unpaid period is refused while skipped history can be closed", async () => {
  await db.exec("INSERT INTO admin_finance_monthly_closures(empresa_id,month,status) VALUES(1,'2027-01-01','closed')");
  await assert.rejects(create(), /cerrado/i);
  await create({ nextUnpaidNumber: 2 });
  assert.equal((await readContracts(db, 1)).length, 1);
});

test("a closed overdue installment isolates its contract and reports the blocked number without losing current debt", async () => {
  const overdue = await create();
  await db.exec("INSERT INTO admin_finance_monthly_closures(empresa_id,month,status) VALUES(1,'2027-01-01','closed')");
  const current = await create({ nextUnpaidNumber: 2 });
  const result = await materialize("2027-02-01");
  assert.equal(result.created, 1);
  assert.equal(result.blocked.length, 1);
  const [issue] = result.blocked;
  assert.deepEqual([issue.contractId, issue.number, issue.period], [overdue.contractId, 1, "2027-01"]);
  assert.match(issue.message, /cerrado/i);
  assert.deepEqual((await db.query("SELECT contract_id,installment_number FROM admin_contract_installments")).rows,
    [{ contract_id: current.contractId, installment_number: 2 }]);
  assert.equal((await materialize("2027-02-01")).existing, 1);
});

test("runtime correction trigger refuses mismatched obligation source, month, due date or installment period", async () => {
  const { contractId } = await create();
  await materialize();
  const [{ installmentId }] = (await read()).schedule;
  for (const [field, value] of [
    ["cost_id", "expense:rent"], ["cost_id", `contract:${crypto.randomUUID()}:1`],
    ["cost_id", `contract:${contractId}:2`], ["month", "2027-02"], ["due_date", "2027-01-30"],
  ]) {
    const original = (await db.query("SELECT " + field + "::text AS value FROM admin_cost_obligations")).rows[0].value;
    await db.query("UPDATE admin_cost_obligations SET " + field + "=$1", [value]);
    await db.exec("SET ROLE starlim_app");
    try {
      await assert.rejects(revise(contractId, { correctionInstallmentId: installmentId }), /vínculo|abierta/i);
      assert.deepEqual((await db.query(`SELECT i.amount_cents::int AS installment,o.amount_cents::int AS obligation
        FROM admin_contract_installments i JOIN admin_cost_obligations o ON o.id=i.obligation_id`)).rows,
        [{ installment: 12000, obligation: 12000 }]);
      assert.equal((await read()).revisions.length, 0);
    } finally {
      await db.exec("RESET ROLE");
      await db.query("UPDATE admin_cost_obligations SET " + field + "=$1", [original]);
    }
  }
  await db.exec("UPDATE admin_contract_installments SET period='2027-02'; UPDATE admin_cost_obligations SET month='2027-02'");
  await assert.rejects(revise(contractId, { correctionInstallmentId: installmentId }), /vínculo|abierta/i);
});

test("USD debt rejects ARS payments and E-cheqs, and matching accounts pay and clear exactly once", async () => {
  await create({ currency: "USD" });
  await materialize();
  const [{ obligationId }] = (await read()).schedule;
  await assert.rejects(pay(obligationId, 2000), /USD|moneda/i);
  await db.transaction(tx => payCostObligation(tx, 1, actor, {
    obligationId, requestId: crypto.randomUUID(), accountId: "5", date: today, amountCents: 2000, expectedPaidCents: 0,
  }, today));
  const issue = accountId => db.transaction(tx => instrumentObligationWithEcheq(tx, 1, actor, {
    obligationId, requestId: crypto.randomUUID(), accountId, expectedPaidCents: 2000,
    chequeNumber: "301", beneficiary: "Banco", dueDate: today,
  }, today));
  await assert.rejects(issue("1"), /USD|moneda/i);
  const { id } = await issue("5");
  assert.deepEqual((await db.query("SELECT currency,amount::text FROM admin_outgoing_echeqs")).rows,
    [{ currency: "USD", amount: "100.00" }]);
  const clear = () => db.transaction(tx => clearOutgoingEcheq(tx, 1, actor, { echeqId: id, settlementDate: today }, today));
  await clear();
  await clear();
  assert.deepEqual((await db.query(`SELECT account_id::int,amount::text FROM admin_treasury_movements
    WHERE account_id=5 AND direction='outflow' ORDER BY id`)).rows,
    [{ account_id: 5, amount: "20.00" }, { account_id: 5, amount: "100.00" }]);
});

test("ARS installments reject a USD bank account for payment and issuance", async () => {
  await create();
  await materialize();
  const [{ obligationId }] = (await read()).schedule;
  const input = { obligationId, requestId: crypto.randomUUID(), accountId: "5", expectedPaidCents: 0 };
  await assert.rejects(db.transaction(tx => payCostObligation(tx, 1, actor, {
    ...input, date: today, amountCents: 12000,
  }, today)), /cuenta.*pesos/i);
  await assert.rejects(db.transaction(tx => instrumentObligationWithEcheq(tx, 1, actor, {
    ...input, chequeNumber: "303", beneficiary: "Banco", dueDate: today,
  }, today)), /cuenta.*pesos/i);
  assert.equal((await read()).schedule[0].balanceCents, 12000);
});

test("settlement rechecks linked USD debt against a mismatched legacy instrument without debiting cash", async () => {
  await create({ currency: "USD" });
  await materialize();
  const [{ obligationId }] = (await read()).schedule;
  const { rows: [{ id }] } = await db.query(`INSERT INTO admin_outgoing_echeqs
    (empresa_id,cheque_number,beneficiary,account_id,due_date,amount,source_type,source_id)
    VALUES(1,'302','Banco',1,'2027-01-01',120,'cost_obligation',$1) RETURNING id::text`, [obligationId]);
  await assert.rejects(db.transaction(tx => clearOutgoingEcheq(tx, 1, actor,
    { echeqId: id, settlementDate: today }, today)), /USD|moneda/i);
  assert.equal((await db.query("SELECT status FROM admin_outgoing_echeqs")).rows[0].status, "issued");
  assert.deepEqual((await db.query("SELECT id FROM admin_treasury_movements WHERE source_type='outgoing_echeq_clearing' AND source_id=$1", [id])).rows, []);
});

test("completion requires all managed installments and zero balance, and an audited reversal reopens debt", async () => {
  await create({ installmentCount: 2 });
  await materialize("2027-02-01");
  const [first, last] = (await read()).schedule;
  await pay(last.obligationId, 12000);
  await pay(first.obligationId, 11999);
  await materialize("2027-02-01");
  assert.equal((await read()).status, "active");
  assert.equal((await read()).schedule[0].status, "partially_paid");
  await pay(first.obligationId, 1, 11999);
  await materialize("2027-02-01");
  assert.equal((await db.query("SELECT status FROM admin_contracts")).rows[0].status, "completed");
  const [{ id }] = (await db.query("SELECT id FROM admin_cost_obligation_payments WHERE amount_cents=1")).rows;
  await db.transaction(tx => reverseCostPayment(tx, 1, actor, {
    paymentId: id, date: today, reason: "Reversión auditada",
  }, today));
  await materialize("2027-02-01");
  assert.equal((await read()).status, "active");
  assert.equal((await read()).schedule[0].balanceCents, 1);
});
