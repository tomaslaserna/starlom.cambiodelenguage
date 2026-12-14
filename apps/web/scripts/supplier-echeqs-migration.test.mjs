import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { supplierFixtureSql } from "../src/lib/supplier-payments-fixture.ts";

const migrations = new URL("../../../supabase/migrations/", import.meta.url);
const actor = "11111111-1111-4111-8111-111111111111";
const supplier = "33333333-3333-4333-8333-333333333333";
const otherSupplier = "33333333-3333-4333-8333-333333333334";
const unrelatedSupplier = "33333333-3333-4333-8333-333333333335";
const purchase = "44444444-4444-4444-8444-444444444444";
const otherPurchase = "44444444-4444-4444-8444-444444444445";
const unrelatedPurchase = "44444444-4444-4444-8444-444444444446";
const obligation = "b0000000-0000-4000-8000-000000000001";
const db = new PGlite();

let originalRows;
let supplierEcheq;
let otherSupplierEcheq;

before(async () => {
  const files = readdirSync(migrations);
  const newMigration = files.find((name) => name.endsWith("_administration_contracts_supplier_echeqs.sql"));
  assert.ok(newMigration, "administration contracts and supplier E-cheqs migration is missing");
  await db.exec(obligationFixtureSql);
  await db.exec(supplierFixtureSql);
  await db.exec("ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO starlim_app, authenticated");
  for (const suffix of ["outgoing_echeqs", "monthly_cost_obligations", "administration_daily_workspace"]) {
    const filename = files.find((name) => name.endsWith(`_${suffix}.sql`));
    assert.ok(filename, suffix);
    await db.exec(readFileSync(new URL(filename, migrations), "utf8"));
  }
  await db.query("INSERT INTO suppliers (id, empresa_id) VALUES ($1, 2), ($2, 1)", [otherSupplier, unrelatedSupplier]);
  await db.query(
    "INSERT INTO purchases (id, empresa_id, supplier_id) VALUES ($1, 2, $2), ($3, 1, $4)",
    [otherPurchase, otherSupplier, unrelatedPurchase, unrelatedSupplier],
  );
  await db.exec(
    `INSERT INTO admin_treasury_accounts (id, empresa_id, name, account_type, currency)
     VALUES (5, 1, 'Cuenta dólares', 'bank', 'USD')`,
  );
  await db.query(
    `INSERT INTO admin_cost_obligations (id, empresa_id, cost_id, month, concept, amount_cents, due_date, source_revision)
     VALUES ($1, 1, 'expense:existing', '2027-01', 'Servicio', 10000, '2027-01-31', 0)`,
    [obligation],
  );
  await db.query(
    `INSERT INTO admin_outgoing_echeqs (empresa_id, cheque_number, beneficiary, account_id, due_date, amount,
                                        source_type, source_id, created_by)
     VALUES (1, '001', 'Anterior', 1, '2027-01-31', 100, NULL, NULL, NULL),
            (1, '002', 'Obligación', 1, '2027-01-31', 100, 'cost_obligation', $1, $2)`,
    [obligation, actor],
  );
  originalRows = await legacyRows();
  await db.exec(readFileSync(new URL(newMigration, migrations), "utf8"));
});

after(() => db.close());

async function legacyRows() {
  return (await db.query(
    `SELECT id, empresa_id, cheque_number, beneficiary, account_id, due_date, amount, status,
            source_type, source_id, created_by, created_at, updated_at
       FROM admin_outgoing_echeqs WHERE cheque_number IN ('001', '002') ORDER BY id`,
  )).rows;
}

async function insertEcheq(number, {
  company = 1, sourceType = "supplier", source = supplier, account = 1, currency = "ARS", createdBy = actor,
} = {}) {
  const { rows: [echeq] } = await db.query(
    `INSERT INTO admin_outgoing_echeqs (empresa_id, cheque_number, beneficiary, account_id, due_date, amount,
                                        source_type, source_id, currency, created_by)
     VALUES ($1, $2, 'Proveedor', $3, '2027-01-31', 100, $4, $5, $6, $7) RETURNING id`,
    [company, number, account, sourceType, source, currency, createdBy],
  );
  return echeq.id;
}

function allocate({
  company = 1, echeq = supplierEcheq, supplierId = supplier, purchaseId = purchase,
  currency = "ARS", amount = 10000,
} = {}) {
  return db.query(
    `INSERT INTO admin_outgoing_echeq_allocations
       (empresa_id, echeq_id, supplier_id, purchase_id, currency, amount_cents, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING amount_cents, created_at`,
    [company, echeq, supplierId, purchaseId, currency, amount, actor],
  );
}

test("supplier sources extend E-cheq linkage while preserving legacy rows and obligation uniqueness", async () => {
  assert.deepEqual(await legacyRows(), originalRows);
  await assert.rejects(insertEcheq("003", { sourceType: "cost_obligation", source: obligation }), { code: "23505" });
  await assert.rejects(insertEcheq("004", { sourceType: "cost_obligation", source: supplier }), { code: "23503" });
  await assert.rejects(insertEcheq("005", { sourceType: null, source: supplier }), { code: "23514" });
  await assert.rejects(insertEcheq("006", { source: null }), { code: "23514" });
  await assert.rejects(insertEcheq("007", { source: otherSupplier }), { code: "23503" });
  await assert.rejects(insertEcheq("008", { account: 5 }), { code: "23503" });
  await assert.rejects(insertEcheq("009", { account: 5, currency: "USD" }), { code: "23514" });
  await assert.rejects(insertEcheq("010", { currency: null }), { code: "23514" });
  supplierEcheq = await insertEcheq("011");
  assert.notEqual(await insertEcheq("012"), supplierEcheq);
  otherSupplierEcheq = await insertEcheq("013", { company: 2, source: otherSupplier, account: 2 });
});

test("immutable allocation identity and positive cents describe a single supplier purchase", async () => {
  await assert.rejects(allocate({ amount: 0 }), { code: "23514" });
  await assert.rejects(allocate({ amount: -1 }), { code: "23514" });
  await assert.rejects(allocate({ amount: "99.75" }), { code: "22P02" });
  await assert.rejects(allocate({ currency: "USD" }), { code: "23514" });
  const { rows: [allocation] } = await allocate();
  assert.equal(Number(allocation.amount_cents), 10000);
  assert.ok(allocation.created_at);
  await assert.rejects(allocate(), { code: "23505" });
});

test("allocation references enforce company, supplier, and instrument together", async () => {
  await assert.rejects(allocate({ echeq: otherSupplierEcheq }), { code: "23503" });
  await assert.rejects(allocate({ purchaseId: otherPurchase }), { code: "23503" });
  await assert.rejects(allocate({ purchaseId: unrelatedPurchase }), { code: "23503" });
  await assert.rejects(allocate({ supplierId: unrelatedSupplier, purchaseId: unrelatedPurchase }), { code: "23503" });
  await assert.rejects(allocate({ echeq: originalRows[1].id }), { code: "23503" });
  await allocate({ company: 2, echeq: otherSupplierEcheq, supplierId: otherSupplier, purchaseId: otherPurchase });
});

test("allocation RLS hides the other company and only permits runtime inserts and reads", async () => {
  const { rows: [acl] } = await db.query(
    `SELECT relrowsecurity,
            has_table_privilege('starlim_app', oid, 'SELECT') AS app_select,
            has_table_privilege('starlim_app', oid, 'INSERT') AS app_insert,
            has_table_privilege('starlim_app', oid, 'UPDATE') AS app_update,
            has_table_privilege('starlim_app', oid, 'DELETE') AS app_delete,
            has_table_privilege('authenticated', oid, 'SELECT') AS api_select
       FROM pg_class WHERE oid = 'public.admin_outgoing_echeq_allocations'::regclass`,
  );
  assert.deepEqual(acl, {
    relrowsecurity: true, app_select: true, app_insert: true, app_update: false, app_delete: false, api_select: false,
  });
  await db.exec("SET ROLE starlim_app");
  try {
    assert.deepEqual((await db.query("SELECT empresa_id FROM admin_outgoing_echeq_allocations")).rows, []);
    await db.exec("SELECT set_config('app.current_empresa_id', '1', false)");
    assert.deepEqual((await db.query("SELECT empresa_id FROM admin_outgoing_echeq_allocations")).rows, [{ empresa_id: 1 }]);
    await assert.rejects(
      allocate({ company: 2, echeq: otherSupplierEcheq, supplierId: otherSupplier, purchaseId: otherPurchase }),
      { code: "42501" },
    );
    await assert.rejects(insertEcheq("014", { createdBy: null }), { code: "42501" });
    await assert.rejects(db.query("UPDATE admin_outgoing_echeq_allocations SET amount_cents = 1"), { code: "42501" });
    await assert.rejects(db.query("DELETE FROM admin_outgoing_echeq_allocations"), { code: "42501" });
    await assert.rejects(db.query("UPDATE admin_outgoing_echeqs SET source_id = NULL"), { code: "42501" });
  } finally {
    await db.exec("RESET ROLE");
  }
});
