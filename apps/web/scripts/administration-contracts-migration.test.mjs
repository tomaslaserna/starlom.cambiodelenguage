import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { supplierFixtureSql } from "../src/lib/supplier-payments-fixture.ts";

const migrations = new URL("../../../supabase/migrations/", import.meta.url);
const actor = "11111111-1111-4111-8111-111111111111";
const supplier = "33333333-3333-4333-8333-333333333333";
const contractId = "a0000000-0000-4000-8000-000000000001";
const revisionId = "a0000000-0000-4000-8000-000000000002";
const obligationId = "b0000000-0000-4000-8000-000000000001";
const otherObligationId = "b0000000-0000-4000-8000-000000000002";
const unlinkedObligationId = "b0000000-0000-4000-8000-000000000003";
const db = new PGlite();

before(async () => {
  const files = readdirSync(migrations);
  const newMigration = files.find((name) => name.endsWith("_administration_contracts_supplier_echeqs.sql"));
  assert.ok(newMigration, "administration contracts and supplier E-cheqs migration is missing");
  await db.exec(obligationFixtureSql);
  await db.exec(supplierFixtureSql);
  await db.exec("ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO starlim_app, authenticated");
  for (const suffix of [
    "outgoing_echeqs",
    "monthly_cost_obligations",
    "administration_daily_workspace",
    "administration_contracts_supplier_echeqs",
  ]) {
    const filename = files.find((name) => name.endsWith(`_${suffix}.sql`));
    assert.ok(filename, suffix);
    await db.exec(readFileSync(new URL(filename, migrations), "utf8"));
  }
  await db.query(
    `INSERT INTO admin_cost_obligations (id, empresa_id, cost_id, month, concept, amount_cents, due_date, source_revision)
     VALUES ($1, 1, 'contract:demo', '2027-01', 'Préstamo', 10000, '2027-01-31', 0),
            ($2, 2, 'contract:other', '2027-01', 'Otra empresa', 10000, '2027-01-31', 0),
            ($3, 1, 'contract:unlinked', '2027-01', 'Cuota sin vincular', 10000, '2027-01-31', 0)`,
    [obligationId, otherObligationId, unlinkedObligationId],
  );
});

after(() => db.close());

function insertContract({
  id = crypto.randomUUID(), company = 1, status = "active", kind = "loan",
  treatment = "debt_amortization", account = null, supplierId = null, currency = "ARS",
  amount = 10000, principal = 10000, interest = 0,
} = {}) {
  return db.query(
    `INSERT INTO admin_contracts
       (id, empresa_id, name, kind, treatment, status, start_date, first_due_date,
        due_day, installment_count, result_category, amount_cents, principal_cents, interest_cents,
        planned_account_id, supplier_id, currency, created_by)
     VALUES ($1, $2, 'Préstamo', $3, $4, $5, '2027-01-01', '2027-01-31',
             31, 6, 'Financieros', $6, $7, $8, $9, $10, $11, $12) RETURNING id, created_at, updated_at, next_unpaid_number`,
    [id, company, kind, treatment, status, amount, principal, interest, account, supplierId, currency, actor],
  );
}

function insertRevision({ id = crypto.randomUUID(), contract = contractId, company = 1, amount = 10000, principal = 6000, interest = 4000 } = {}) {
  return db.query(
    `INSERT INTO admin_contract_revisions
       (id, empresa_id, contract_id, effective_installment_number, amount_cents, principal_cents, interest_cents,
        reason, created_by)
     VALUES ($1, $2, $3, 1, $4, $5, $6, 'Ajuste manual', $7) RETURNING created_at`,
    [id, company, contract, amount, principal, interest, actor],
  );
}

function insertInstallment({
  contract = contractId, company = 1, obligation = obligationId, status = "pending", number = 1,
  currency = "ARS", treatment = "debt_amortization", amount = 10000, principal = 7000, interest = 3000, revision = null,
} = {}) {
  return db.query(
    `INSERT INTO admin_contract_installments
       (empresa_id, contract_id, obligation_id, installment_number, period, due_date, status, currency,
        treatment, revision_id, amount_cents, principal_cents, interest_cents, created_by)
     VALUES ($1, $2, $3, $4, '2027-01', '2027-01-31', $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id, created_at, updated_at`,
    [company, contract, obligation, number, status, currency, treatment, revision, amount, principal, interest, actor],
  );
}

test("contract headers record their schedule, actor, and permitted states", async () => {
  for (const status of ["draft", "active", "completed", "cancelled"]) {
    const { rows: [contract] } = await insertContract({ status });
    assert.ok(contract.created_at);
    assert.ok(contract.updated_at);
    assert.equal(contract.next_unpaid_number, 1);
  }
  await assert.rejects(insertContract({ status: "pending" }), { code: "23514" });

  for (const [kind, treatment] of [
    ["rental", "expense"], ["service", "financial_only"], ["insurance", "expense"], ["other", "expense"],
  ]) {
    await insertContract({ kind, treatment });
  }
  await assert.rejects(insertContract({ kind: "one_off" }), { code: "23514" });
  await assert.rejects(insertContract({ treatment: "expense" }), { code: "23514" });
  await assert.rejects(insertContract({ currency: "usd" }), { code: "23514" });
});

test("contract monetary fields are positive integer cents with nonnegative matching components", async () => {
  await insertContract({ id: contractId, account: 1, supplierId: supplier });
  for (const amounts of [
    { amount: 0, principal: 0, interest: 0 },
    { amount: 10000, principal: 10001, interest: -1 },
    { amount: 10000, principal: 10000, interest: 1 },
  ]) {
    await assert.rejects(insertContract(amounts), { code: "23514" });
    await assert.rejects(insertRevision(amounts), { code: "23514" });
    await assert.rejects(insertInstallment(amounts), { code: "23514" });
  }
  await assert.rejects(insertContract({ amount: "1.25" }), { code: "22P02" });
  const { rows: [revision] } = await insertRevision({ id: revisionId });
  assert.ok(revision.created_at);
});

test("company and contract foreign keys prevent cross-tenant and unrelated schedule links", async () => {
  const otherContract = (await insertContract({ company: 2 })).rows[0].id;
  const secondContract = (await insertContract()).rows[0].id;
  await assert.rejects(insertContract({ company: 2, supplierId: supplier }), { code: "23503" });
  await assert.rejects(insertContract({ account: 2 }), { code: "23503" });
  await assert.rejects(insertContract({ account: 1, currency: "USD" }), { code: "23503" });
  await assert.rejects(insertRevision({ contract: otherContract }), { code: "23503" });
  await assert.rejects(insertInstallment({ contract: otherContract }), { code: "23503" });
  await assert.rejects(insertInstallment({ obligation: otherObligationId }), { code: "23503" });
  await assert.rejects(insertInstallment({ contract: secondContract, revision: revisionId }), { code: "23503" });
  await assert.rejects(insertInstallment({ currency: "USD" }), { code: "23503" });
});

test("installments admit only lifecycle states and uniquely identify obligation debt", async () => {
  for (const [offset, status] of ["pending", "partially_paid", "instrumented", "paid", "cancelled", "replaced"].entries()) {
    const obligation = crypto.randomUUID();
    await db.query(
      `INSERT INTO admin_cost_obligations (id, empresa_id, cost_id, month, concept, amount_cents, due_date, source_revision)
       VALUES ($1, 1, $2, '2027-01', 'Cuota', 10000, '2027-01-31', 0)`,
      [obligation, `contract:demo:${offset}`],
    );
    const { rows: [installment] } = await insertInstallment({ obligation, status, number: offset + 2, revision: revisionId });
    assert.ok(installment.created_at);
    assert.ok(installment.updated_at);
  }
  await assert.rejects(insertInstallment({ status: "draft" }), { code: "23514" });
  await insertInstallment();
  await assert.rejects(insertInstallment({
    obligation: unlinkedObligationId,
  }), { code: "23505", constraint: "admin_contract_installments_identity_key" });
  await assert.rejects(insertInstallment({ number: 20 }), { code: "23505", constraint: "admin_contract_installments_obligation_key" });
});

test("the runtime can manage current statuses and cannot rewrite paid or historical amounts", async () => {
  const tables = ["admin_contracts", "admin_contract_revisions", "admin_contract_installments"];
  const { rows } = await db.query(
    `SELECT relrowsecurity FROM pg_class
     WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`, [tables],
  );
  assert.deepEqual(rows, tables.map(() => ({ relrowsecurity: true })));
  for (const table of tables) {
    const { rows: [privileges] } = await db.query(
      `SELECT has_table_privilege('starlim_app', $1, 'SELECT') AS app_select,
              has_table_privilege('starlim_app', $1, 'INSERT') AS app_insert,
              has_table_privilege('starlim_app', $1, 'UPDATE') AS app_update,
              has_table_privilege('starlim_app', $1, 'DELETE') AS app_delete,
              has_table_privilege('authenticated', $1, 'SELECT') AS api_select`, [table],
    );
    assert.deepEqual(privileges, { app_select: true, app_insert: true, app_update: false, app_delete: false, api_select: false });
  }

  await db.exec("SET ROLE starlim_app");
  try {
    assert.equal((await db.query("SELECT id FROM admin_contracts")).rows.length, 0);
    await db.exec("SELECT set_config('app.current_empresa_id', '1', false)");
    assert.equal((await db.query("SELECT id FROM admin_contracts WHERE empresa_id = 2")).rows.length, 0);
    assert.equal((await db.query("SELECT id FROM admin_contract_revisions")).rows.length, 1);
    assert.equal((await db.query("SELECT id FROM admin_contract_installments")).rows.length, 7);
    await assert.rejects(insertContract({ company: 2 }), { code: "42501" });
    await db.query("UPDATE admin_contracts SET status = 'completed' WHERE id = $1", [contractId]);
    await db.query("UPDATE admin_contract_installments SET status = 'paid' WHERE installment_number = 1");
    await assert.rejects(
      db.query("UPDATE admin_contract_installments SET status = 'pending' WHERE installment_number = 1"),
      { code: "23514" },
    );
    await assert.rejects(db.query("UPDATE admin_contract_installments SET amount_cents = 123"), { code: "42501" });
    await assert.rejects(db.query("UPDATE admin_contract_revisions SET amount_cents = 123"), { code: "42501" });
    await assert.rejects(db.query("DELETE FROM admin_contracts"), { code: "42501" });
    await db.exec("SELECT set_config('app.current_empresa_id', '2', false)");
    for (const table of tables.slice(1)) {
      assert.equal((await db.query(`SELECT id FROM ${table}`)).rows.length, 0);
    }
  } finally {
    await db.exec("RESET ROLE");
  }
});

test("loan installments cannot expense principal by changing the treatment snapshot", async () => {
  const { rows: [loan] } = await insertContract({ kind: "loan", treatment: "debt_amortization" });
  await assert.rejects(
    insertInstallment({ contract: loan.id, obligation: unlinkedObligationId, treatment: "expense" }),
    { code: "23503" },
  );
});
