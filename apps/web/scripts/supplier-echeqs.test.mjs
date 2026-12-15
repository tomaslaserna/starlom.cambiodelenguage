import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { supplierFixtureSql } from "../src/lib/supplier-payments-fixture.ts";
import { clearOutgoingEcheq, correctOutgoingEcheqDebit } from "../src/lib/administration-daily-core.ts";
import { assertObligationUninstrumented } from "../src/lib/cost-obligations-core.ts";
import { readSupplierPayments, writeSupplierPayment } from "../src/lib/supplier-payments-core.ts";
import {
  issueSupplierEcheq, proposeSupplierEcheqAllocations, reverseSupplierEcheq,
} from "../src/lib/supplier-echeqs.ts";

const db = new PGlite();
const actor = "11111111-1111-4111-8111-111111111111";
const supplierId = "33333333-3333-4333-8333-333333333333";
const older = "44444444-4444-4444-8444-444444444444";
const newer = "44444444-4444-4444-8444-444444444443";
const unrelated = crypto.randomUUID();
const today = "2026-12-15";
const rows = async (query, values) => (await db.query(query, values)).rows;
const allocations = [
  { purchaseId: older, amountCents: 2000, expectedOpenCents: 8000 },
  { purchaseId: newer, amountCents: 7001, expectedOpenCents: 9000 },
];
const issueInput = {
  supplierId, requestId: crypto.randomUUID(), accountId: "1", chequeNumber: "0004",
  dueDate: "2026-12-20", currency: "ARS", amountCents: 9001, allocations,
};
const issue = (changes = {}) => db.transaction(tx =>
  issueSupplierEcheq(tx, 1, actor, { ...issueInput, ...changes }, today));
const reverse = (echeqId, status, requestId = crypto.randomUUID()) => db.transaction(tx =>
  reverseSupplierEcheq(tx, 1, actor, { requestId, echeqId, status, reason: "Banco avisó por teléfono" }, today));
const clear = (echeqId, allowNegativeConfirmed = false) => db.transaction(tx =>
  clearOutgoingEcheq(tx, 1, actor, { echeqId, settlementDate: today, allowNegativeConfirmed }, today));
const paid = async () => (await rows(`SELECT (paid_amount*100)::int cents FROM purchases
  WHERE empresa_id=1 AND supplier_id=$1 AND status='recibida' ORDER BY purchase_date`, [supplierId])).map(r => r.cents);
const movements = () => rows("SELECT direction,amount,source_type,source_id FROM admin_treasury_movements WHERE id<>10");
const ledger = () => rows("SELECT * FROM current_account_movements ORDER BY id");

before(async () => {
  await db.exec(obligationFixtureSql + supplierFixtureSql);
  await db.exec("ALTER TABLE purchases ALTER COLUMN paid_amount TYPE numeric, ALTER COLUMN total_amount TYPE numeric");
  const directory = new URL("../../../supabase/migrations/", import.meta.url);
  const files = readdirSync(directory);
  for (const suffix of [
    "harden_node_runtime_tenant_isolation", "outgoing_echeqs", "monthly_cost_obligations",
    "unified_supplier_payments", "administration_payment_lifecycle", "administration_daily_workspace",
    "administration_contracts_supplier_echeqs",
  ]) {
    const file = files.find(name => name.endsWith("_" + suffix + ".sql"));
    assert.ok(file, suffix);
    await db.exec(readFileSync(new URL(file, directory), "utf8"));
  }
  await db.exec(`SELECT set_config('app.current_empresa_id','1',false);
    INSERT INTO admin_treasury_accounts(id,empresa_id,name,account_type,currency)
    VALUES(5,1,'Banco USD','bank','USD');
    INSERT INTO admin_cost_obligations(id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision)
    VALUES('${supplierId}',1,'salary:9','2026-12','Sueldo',500,'2026-12-31',0);
    INSERT INTO suppliers VALUES ('${unrelated}',1,'Otro proveedor');
    INSERT INTO purchases(id,empresa_id,supplier_id,total_amount,paid_amount,purchase_date,status)
    VALUES ('${newer}',1,'${supplierId}',90,0,'2026-11-07','recibida'),
      ('${unrelated}',1,'${unrelated}',80,0,'2026-11-01','recibida'),
      (gen_random_uuid(),1,'${supplierId}',80,0,'2026-11-01','cancelada'),
      (gen_random_uuid(),1,'${supplierId}',80,0,'2026-11-01','pendiente');
  `);
});
after(() => db.close());
beforeEach(() => db.exec(`
  RESET ROLE;
  TRUNCATE audit_log, admin_outgoing_echeqs, payments, current_account_movements,
    admin_finance_monthly_closures CASCADE;
  DELETE FROM admin_treasury_movements WHERE id<>10;
  UPDATE purchases SET total_amount=100,paid_amount=20,status='recibida' WHERE id='${older}';
  UPDATE purchases SET total_amount=90,paid_amount=0,status='recibida' WHERE id='${newer}';
  SET ROLE starlim_app;
`));

test("FIFO proposes only open received purchases in ARS, in purchase order, without writing", async () => {
  const propose = (amount, currency = "ARS") => proposeSupplierEcheqAllocations(db, 1, supplierId, amount, currency);
  assert.deepEqual(await propose(9001), [
    { ...allocations[0], amountCents: 8000 }, { ...allocations[1], amountCents: 1001 },
  ]);
  assert.deepEqual(await propose(1), [{ ...allocations[0], amountCents: 1 }]);
  assert.deepEqual(await proposeSupplierEcheqAllocations(db, 1, supplierId, 1, "ARS", { includeUnallocated: true }), [
    { ...allocations[0], amountCents: 1 }, { ...allocations[1], amountCents: 0 },
  ]);
  await assert.rejects(propose(17001), /supera/i);
  await assert.rejects(propose(500, "USD"), /ARS|pesos/i);
  await assert.rejects(proposeSupplierEcheqAllocations(db, 2, supplierId, 1, "ARS"));
  assert.deepEqual(await paid(), [2000, 0]);
});

test("operator-edited allocations settle the ledger once on simultaneous retries, without cash", async () => {
  const [first, retry] = await Promise.all([issue(), issue()]);
  assert.deepEqual(first, retry);
  await assert.rejects(issue({ chequeNumber: "99" }), /reintento/i);
  assert.deepEqual(await paid(), [4000, 7001]);
  assert.deepEqual(await rows("SELECT source_type,source_id,currency,amount FROM admin_outgoing_echeqs"),
    [{ source_type: "supplier", source_id: supplierId, currency: "ARS", amount: "90.01" }]);
  assert.deepEqual(await rows(`SELECT purchase_id,(debit*100)::int cents,credit::int FROM current_account_movements
    WHERE description LIKE 'Imputación E-cheq %' ORDER BY debit`),
    [{ purchase_id: older, cents: 2000, credit: 0 }, { purchase_id: newer, cents: 7001, credit: 0 }]);
  assert.deepEqual(await movements(), []);
  assert.deepEqual(await rows("SELECT id FROM payments WHERE entity_type='pago'"), []);
  await assertObligationUninstrumented(db, 1, supplierId);
});

test("invalid selections, stale balances, other suppliers, non-ARS, non-bank and closed months are atomic", async () => {
  for (const patch of [
    { amountCents: 9000 }, { amountCents: 9002 }, { currency: "USD" }, { accountId: "2" },
    { accountId: "3" }, { accountId: "4" }, { accountId: "5" }, { supplierId: unrelated },
    { allocations: [] }, { allocations: [{ ...allocations[0], amountCents: 9001 }] },
    { allocations: [allocations[0], { ...allocations[1], purchaseId: older }] },
    { allocations: [allocations[0], { ...allocations[1], expectedOpenCents: 10000 }] },
    { allocations: [{ ...allocations[0], purchaseId: unrelated }, allocations[1]] },
  ]) await assert.rejects(issue(patch), JSON.stringify(patch));
  await db.exec("INSERT INTO admin_finance_monthly_closures(empresa_id,month,status) VALUES(1,'2026-12-01','closed')");
  await assert.rejects(issue(), /cerrado/i);
  assert.deepEqual(await paid(), [2000, 0]);
  assert.deepEqual(await rows("SELECT id FROM admin_outgoing_echeqs"), []);
  assert.deepEqual(await rows("SELECT id FROM current_account_movements"), []);
});

test("two independent issues cannot use the same open balances", async () => {
  const results = await Promise.allSettled([issue(), issue({ requestId: crypto.randomUUID(), chequeNumber: "5" })]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.match(results.find(r => r.status === "rejected").reason.message, /saldo/i);
  assert.deepEqual(await paid(), [4000, 7001]);
});

test("clearing a supplier sharing an ID with a salary only debits its own bank once", async () => {
  const { id } = await issue();
  const beforeDebit = await ledger();
  await assert.rejects(clear(id), /saldo/i);
  await Promise.all([clear(id, true), clear(id, true)]);
  await assert.rejects(reverse(id, "returned"), /procesado|debitado/i);
  assert.deepEqual(await paid(), [4000, 7001]);
  assert.deepEqual(await movements(), [{ direction: "outflow", amount: "90.01", source_type: "outgoing_echeq_clearing", source_id: id }]);
  assert.deepEqual(await ledger(), beforeDebit);
});

for (const status of ["returned", "cancelled"]) {
  test(status + " restores exact allocations, preserving a later partial payment and immutable history", async () => {
    const { id } = await issue();
    if (status === "returned") await db.exec("UPDATE admin_outgoing_echeqs SET status='accepted'");
    const snapshot = await rows("SELECT * FROM admin_outgoing_echeq_allocations ORDER BY purchase_id");
    assert.deepEqual(snapshot.map(a => Number(a.amount_cents)), [7001, 2000]);
    await db.transaction(tx => writeSupplierPayment(tx, 1, actor, {
      intent: "pay", purchaseId: newer, requestId: crypto.randomUUID(), date: today,
      amountCents: 499, expectedPaidCents: 7001, accountId: "1", allowNegativeConfirmed: true,
    }, today));
    const cash = await movements();
    const key = crypto.randomUUID();
    await reverse(id, status, key);
    await reverse(id, status, key);
    await assert.rejects(reverse(id, status));
    await assert.rejects(clear(id, true));
    assert.deepEqual(await paid(), [2000, 499]);
    assert.deepEqual(await movements(), cash);
    assert.deepEqual(await rows("SELECT status FROM admin_outgoing_echeqs"), [{ status }]);
    assert.deepEqual(await rows("SELECT * FROM admin_outgoing_echeq_allocations ORDER BY purchase_id"), snapshot);
    assert.deepEqual(await rows(`SELECT (credit*100)::int cents FROM current_account_movements
      WHERE description LIKE 'Reversión E-cheq %' ORDER BY credit`),
      [{ cents: 2000 }, { cents: 7001 }]);
    await checkLedger(older, "80");
    await checkLedger(newer, "85.01");
  });
}

test("a changed purchase blocks the entire reversal with an actionable error", async () => {
  const { id } = await issue();
  const originalLedger = await ledger();
  await db.query("UPDATE purchases SET paid_amount=19 WHERE id=$1", [older]);
  await assert.rejects(reverse(id, "cancelled"), /revisá.*compra/i);
  assert.deepEqual(await paid(), [1900, 7001]);
  assert.deepEqual(await rows("SELECT status FROM admin_outgoing_echeqs"), [{ status: "issued" }]);
  assert.deepEqual(await ledger(), originalLedger);
});

test("supplier instruments missing allocations cannot clear or reverse", async () => {
  const [{ id }] = await rows(`INSERT INTO admin_outgoing_echeqs
    (empresa_id,cheque_number,beneficiary,account_id,due_date,amount,created_by,source_type,source_id,currency)
    VALUES(1,'8','Proveedor',1,$1,10,$2,'supplier',$3,'ARS') RETURNING id::text`, [today, actor, supplierId]);
  await assert.rejects(clear(id, true), /imputaciones/i);
  await assert.rejects(reverse(id, "returned"), /imputaciones/i);
  assert.deepEqual(await movements(), []);
});

test("a second instrument against the residual balance survives reversal of the first", async () => {
  const { id } = await issue();
  const next = await issue({ requestId: crypto.randomUUID(), chequeNumber: "5", amountCents: 1999,
    allocations: [{ purchaseId: newer, expectedOpenCents: 1999, amountCents: 1999 }] });
  await reverse(id, "cancelled");
  assert.deepEqual(await paid(), [2000, 1999]);
  await clear(next.id, true);
  assert.deepEqual(await paid(), [2000, 1999]);
});

function loadCommands(file, dependencies) {
  const source = readFileSync(new URL(`../src/lib/${file}.ts`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const commands = {};
  Function("require", "exports", compiled)(name => dependencies[name] ?? {}, commands);
  return commands;
}

test("finance requires both write permissions for commercial changes and treasury for debit", async () => {
  const finance = loadCommands("finance", {
    "@/lib/route-auth": {
      ADMIN_TREASURY_WRITE_PERMISSION: "treasury",
      ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION: "payables",
      requireSessionPermission: async (session, keys) => {
        if (!keys.some(k => session.permissions.includes(k))) throw Error("Sin permiso");
      },
      sessionAllows: async () => false,
    },
    "@/lib/db": {
      withCompanyContext: (_, fn) => db.transaction(fn),
      queryWithCompanyContext: (_, sql, params) => sql.includes("FROM admin_outgoing_echeqs")
        ? db.query(sql, params) : { rows: [] },
    },
    "@/lib/treasury-read": { readTreasuryAccounts: async () => [] },
    "@/lib/timezone": { localDateIso: () => today },
    "./administration-daily-core": { clearOutgoingEcheq },
    "./supplier-echeqs": { issueSupplierEcheq, reverseSupplierEcheq },
  });
  const session = { companyId: 1, userId: actor, permissions: ["treasury", "payables"] };
  for (const permissions of [["treasury"], ["payables"]]) {
    const restricted = { ...session, permissions };
    await assert.rejects(finance.issueSupplierEcheqForSession(restricted, issueInput), /permiso/);
    await assert.rejects(finance.reverseSupplierEcheqForSession(restricted, {}), /permiso/);
  }
  const { id } = await finance.issueSupplierEcheqForSession(session, issueInput);
  await db.query(`INSERT INTO admin_outgoing_echeqs
    (empresa_id,cheque_number,beneficiary,account_id,due_date,amount,currency)
    VALUES(1,'99','Exterior',5,$1,15,'USD')`, [today]);
  const balances = await finance.getTreasuryBalances(1);
  assert.equal(balances.meta.outgoingEchecks, 90.01);
  assert.equal(balances.outgoingEchecks.find(e => e.id === id).sourceId, supplierId);
  assert.equal(balances.outgoingEchecks.find(e => e.number === "99").currency, "USD");
  const debit = { echeqId: id, settlementDate: today, allowNegativeConfirmed: true };
  await assert.rejects(finance.settleOutgoingEcheq({ ...session, permissions: ["payables"] }, debit), /permiso/);
  await finance.settleOutgoingEcheq({ ...session, permissions: ["treasury"] }, debit);
  assert.equal((await movements()).length, 1);
});

test("fractional FIFO floors each balance, skips sub-cent remainders and never proposes an advance", async () => {
  await db.query("UPDATE purchases SET total_amount=10,paid_amount=0.004 WHERE id=$1", [older]);
  assert.deepEqual(await proposeSupplierEcheqAllocations(db, 1, supplierId, 1000, "ARS"), [
    { purchaseId: older, expectedOpenCents: 999, amountCents: 999 },
    { purchaseId: newer, expectedOpenCents: 9000, amountCents: 1 },
  ]);
  await db.query("UPDATE purchases SET total_amount=0.009 WHERE id=$1", [newer]);
  await assert.rejects(proposeSupplierEcheqAllocations(db, 1, supplierId, 1000, "ARS"), /supera/i);
});

test("a direct payment cannot spend a fractional remainder after an instrument", async () => {
  await db.query("UPDATE purchases SET total_amount=10,paid_amount=0.004 WHERE id=$1", [older]);
  await issue({ amountCents: 998, allocations: [{ purchaseId: older, expectedOpenCents: 999, amountCents: 998 }] });
  const pay = amountCents => db.transaction(tx => writeSupplierPayment(tx, 1, actor, {
    intent: "pay", requestId: crypto.randomUUID(), purchaseId: older, date: today, accountId: "1",
    amountCents, expectedPaidCents: 998, allowNegativeConfirmed: true,
  }, today));
  await assert.rejects(pay(2), /supera/);
  assert.equal((await readSupplierPayments(db, 1)).find(row => row.id === older).balanceCents, 1);
  await pay(1);
  assert.deepEqual(await rows("SELECT paid_amount=9.994 AS exact FROM purchases WHERE id=$1", [older]), [{ exact: true }]);
});

test("debit correction is an immutable inverse, preserves supplier settlement, and rejects stale re-debits", async () => {
  const { id } = await issue();
  await clear(id, true);
  const [{ movementId }] = await rows(`SELECT id::text AS "movementId" FROM admin_treasury_movements
    WHERE source_type='outgoing_echeq_clearing' AND source_id=$1`, [id]);
  const input = { requestId: crypto.randomUUID(), echeqId: id, movementId, date: today, reason: "Débito duplicado" };
  const correct = patch => db.transaction(tx => correctOutgoingEcheqDebit(tx, 1, actor, { ...input, ...patch }, today));
  await assert.rejects(correct({ date: "2026-12-14" }), /Fecha/);
  await assert.rejects(correct({ movementId: "10" }), /coincide/);
  await db.exec("RESET ROLE; INSERT INTO admin_finance_monthly_closures(empresa_id,month,status) VALUES(1,'2026-12-01','closed'); SET ROLE starlim_app");
  await assert.rejects(correct(), /cerrado/);
  await db.exec("RESET ROLE; TRUNCATE admin_finance_monthly_closures; SET ROLE starlim_app");
  const inverse = await correct();
  assert.deepEqual(await correct(), inverse);
  assert.deepEqual(await movements(), [
    { direction: "outflow", amount: "90.01", source_type: "outgoing_echeq_clearing", source_id: id },
    { direction: "inflow", amount: "90.01", source_type: "outgoing_echeq_reversal", source_id: movementId },
  ]);
  assert.deepEqual(await paid(), [4000, 7001]);
  assert.equal((await rows("SELECT * FROM audit_log WHERE action='administration.daily.instrument-correction'")).length, 1);
  await assert.rejects(clear(id, true), /pendiente cambió/);
  await db.transaction(tx => clearOutgoingEcheq(tx, 1, actor, {
    echeqId: id, settlementDate: today, allowNegativeConfirmed: true,
    expected: { accountId: "1", amountCents: 9001, correctionId: inverse.movementId },
  }, today));
  await assert.rejects(correct({ requestId: crypto.randomUUID() }), /coincide/);
  assert.equal((await movements()).length, 3);
  assert.deepEqual(await paid(), [4000, 7001]);
});

test("missing opening entries are reconciled on the issue date, never in a closed purchase month", async () => {
  await db.exec("RESET ROLE; INSERT INTO admin_finance_monthly_closures(empresa_id, month, status) VALUES(1,'2026-11-01','closed'); SET ROLE starlim_app");
  await issue();
  assert.equal((await rows("SELECT * FROM current_account_movements WHERE movement_date<>$1", [today])).length, 0);
  assert.ok((await ledger()).some(row => row.description.includes("2026-11-06")));
  await checkLedger(older, "60");
});

test("fractional debt blocks upward rounding under lock and a valid reversal preserves exact prior paid", async () => {
  await db.query("UPDATE purchases SET total_amount=10,paid_amount=0.004 WHERE id=$1", [older]);
  const input = (amountCents, expectedOpenCents) => ({
    amountCents, allocations: [{ purchaseId: older, expectedOpenCents, amountCents }],
  });
  await assert.rejects(issue(input(1000, 1000)), /saldo/i);
  await assert.rejects(issue(input(1000, 999)), /saldo/i);
  const { id } = await issue(input(999, 999));
  assert.deepEqual(await rows("SELECT paid_amount=9.994 AS exact FROM purchases WHERE id=$1", [older]), [{ exact: true }]);
  await reverse(id, "returned");
  assert.deepEqual(await rows("SELECT paid_amount=0.004 AS exact FROM purchases WHERE id=$1", [older]), [{ exact: true }]);
});

test("fractional historical overpayment caused by cent rounding does not prevent exact reversal", async () => {
  await db.query("UPDATE purchases SET total_amount=10,paid_amount=10.004 WHERE id=$1", [older]);
  const [{ id }] = await rows(`INSERT INTO admin_outgoing_echeqs
    (empresa_id,cheque_number,beneficiary,account_id,due_date,amount,created_by,source_type,source_id,currency)
    VALUES(1,'9','Proveedor',1,$1,10,$2,'supplier',$3,'ARS') RETURNING id::text`, [today, actor, supplierId]);
  await db.query(`INSERT INTO admin_outgoing_echeq_allocations
    (empresa_id,echeq_id,purchase_id,supplier_id,currency,amount_cents,created_by)
    VALUES(1,$1,$2,$3,'ARS',1000,$4)`, [id, older, supplierId, actor]);
  await db.query(`INSERT INTO current_account_movements(purchase_id,debit,credit,description,entity_type,empresa_id)
    VALUES($1,10,0,'Imputación E-cheq 9','proveedor',1)`, [older]);
  await reverse(id, "cancelled");
  await checkLedger(older, "9.996");
});

test("fractional rounding allowance does not hide a larger purchase discrepancy", async () => {
  const { id } = await issue();
  await db.query("UPDATE purchases SET total_amount=39.99 WHERE id=$1", [older]);
  await assert.rejects(reverse(id, "returned"), /revisá.*compra/i);
  assert.deepEqual(await paid(), [4000, 7001]);
});

async function checkLedger(purchaseId, expected) {
  const result = await rows(`
    SELECT p.total_amount-COALESCE(p.paid_amount,0)=$2::numeric AS purchase_matches,
           COALESCE(sum(m.credit-m.debit),0)=$2::numeric AS ledger_matches
    FROM purchases p LEFT JOIN current_account_movements m
      ON m.empresa_id=p.empresa_id AND m.purchase_id=p.id AND m.entity_type='proveedor'
    WHERE p.empresa_id=1 AND p.id=$1 GROUP BY p.id`, [purchaseId, expected]);
  assert.deepEqual(result, [{ purchase_matches: true, ledger_matches: true }]);
}

test("opening credit keeps paid and unpaid purchases reconciled through retry, reversal and direct payment", async () => {
  const { id } = await issue();
  await issue();
  await checkLedger(older, "60");
  await checkLedger(newer, "19.99");
  await reverse(id, "returned");
  await checkLedger(older, "80");
  await checkLedger(newer, "90");
  const { executeSupplierPayment } = loadCommands("purchases", {
    "@/lib/db": { withCompanyContext: (_, fn) => db.transaction(fn) },
  });
  await executeSupplierPayment({ companyId: 1, userId: actor }, newer, { amount: 30, date: today, notes: "" });
  await checkLedger(newer, "60");
  assert.deepEqual(await rows(`SELECT credit::int AS amount FROM current_account_movements
    WHERE description LIKE 'Compra registrada%' ORDER BY amount`), [{ amount: 90 }, { amount: 100 }]);
});

test("opening credit is reused, reversal credits and prior recorded debits are accounted for separately", async () => {
  await db.exec(`INSERT INTO current_account_movements(purchase_id,debit,credit,description,entity_type,empresa_id)
    VALUES ('${older}',20,0,'Pago previo','proveedor',1),
      ('${older}',12,0,'Imputación E-cheq 7','proveedor',1),
      ('${older}',0,12,'Reversión E-cheq 7','proveedor',1),
      ('${newer}',0,90,'Compra registrada - Compra ${newer}','proveedor',1)`);
  const { id } = await issue();
  await checkLedger(older, "60");
  await checkLedger(newer, "19.99");
  await reverse(id, "cancelled");
  await checkLedger(older, "80");
  await checkLedger(newer, "90");
});
