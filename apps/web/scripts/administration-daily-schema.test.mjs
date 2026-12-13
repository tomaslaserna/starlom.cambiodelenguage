import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";

const migrations = new URL("../../../supabase/migrations/", import.meta.url);
const requestId = "22222222-2222-4222-8222-222222222222";
const otherRequestId = "22222222-2222-4222-8222-222222222223";
const obligationId = "33333333-3333-4333-8333-333333333331";
const otherObligationId = "33333333-3333-4333-8333-333333333332";
const actorId = "11111111-1111-4111-8111-111111111111";

const migration = (name) => readFileSync(new URL(name, migrations), "utf8");

async function asCompany(db, id) {
  await db.exec("SET ROLE starlim_app");
  await db.query("SELECT set_config('app.current_empresa_id', $1, false)", [String(id)]);
}

function insertExpense(db, companyId, id, costId, obligation, movement = null, vat = 2100) {
  return db.query(
    `INSERT INTO admin_occasional_expenses (
       empresa_id, request_id, cost_id, expense_date, detail, gross_cents, net_cents,
       vat_cents, vat_recoverable, settlement_state, obligation_id, movement_id, created_by
     ) VALUES ($1, $2, $3, '2026-11-24', 'Trabajo de mantenimiento', 12100, 10000,
       $4, true, $5, $6, $7, $8)`,
    [companyId, id, costId, vat, movement === null ? "pending" : "paid", obligation, movement, actorId],
  );
}

function insertCheque(db, number, sourceId, {
  status = "issued", sourceType = "cost_obligation", accountId = 1, createdBy = actorId,
} = {}) {
  return db.query(
    `INSERT INTO admin_outgoing_echeqs (
       empresa_id, cheque_number, beneficiary, account_id, due_date, amount,
       status, source_type, source_id, created_by
     ) VALUES (1, $1, 'Proveedor demo', $2, '2026-11-28', 121, $3, $4, $5, $6)`,
    [number, accountId, status, sourceType, sourceId, createdBy],
  );
}

test("daily administration persistence contract", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(obligationFixtureSql);
  await db.exec(migration("20260801200352_harden_node_runtime_tenant_isolation.sql"));
  await db.exec(migration("20261016130345_outgoing_echeqs.sql"));
  await db.exec(migration("20261124195400_monthly_cost_obligations.sql"));
  await db.exec(migration("20261125164631_administration_payment_lifecycle.sql"));
  await db.query(
    `INSERT INTO admin_cost_obligations (id, empresa_id, cost_id, month, concept, amount_cents, due_date, source_revision)
     VALUES ($1, 1, 'expense:repair', '2026-11', 'Mantenimiento', 12100, '2026-11-28', 0),
            ($2, 2, 'expense:repair', '2026-11', 'Mantenimiento', 12100, '2026-11-28', 0)`,
    [obligationId, otherObligationId],
  );
  await db.exec(`
    INSERT INTO admin_outgoing_echeqs (empresa_id, cheque_number, beneficiary, account_id, due_date, amount)
    VALUES (1, '100', 'Proveedor histórico', 1, '2026-11-28', 375.50);
  `);
  const legacyCheque = (await db.query("SELECT to_jsonb(c) AS cheque FROM admin_outgoing_echeqs c")).rows;
  const legacyMovements = (await db.query("SELECT * FROM admin_treasury_movements")).rows;

  const matches = readdirSync(migrations).filter((name) => name.endsWith("_administration_daily_workspace.sql"));
  assert.equal(matches.length, 1, "expected one administration daily workspace migration");
  await db.exec(migration(matches[0]));

  await t.test("keeps all existing treasury and outgoing E-cheq data", async () => {
    assert.deepEqual((await db.query("SELECT * FROM admin_treasury_movements")).rows, legacyMovements);
    assert.deepEqual((await db.query(
      "SELECT to_jsonb(c) - ARRAY['source_type', 'source_id'] AS cheque FROM admin_outgoing_echeqs c",
    )).rows, legacyCheque);
    assert.deepEqual((await db.query("SELECT source_type, source_id FROM admin_outgoing_echeqs")).rows, [
      { source_type: null, source_id: null },
    ]);
  });

  await t.test("persists the expense and rejects duplicate company request IDs", async () => {
    const { rows: movements } = await db.query(`
      INSERT INTO admin_treasury_movements (empresa_id, account_id, movement_date, direction, amount, concept)
      VALUES (1, 1, '2026-11-24', 'outflow', 121, 'Pago de mantenimiento') RETURNING id::text
    `);
    const movementId = movements[0].id;
    await asCompany(db, 1);
    await insertExpense(db, 1, requestId, "expense:repair", obligationId);
    const { rows } = await db.query(`
      SELECT request_id, cost_id, expense_date::text, gross_cents::text, net_cents::text,
             vat_cents::text, vat_recoverable, detail, settlement_state, obligation_id, movement_id,
             created_by, created_at IS NOT NULL AS audited
      FROM admin_occasional_expenses
    `);
    assert.deepEqual(rows, [{
      request_id: requestId, cost_id: "expense:repair", expense_date: "2026-11-24",
      gross_cents: "12100", net_cents: "10000", vat_cents: "2100", vat_recoverable: true,
      detail: "Trabajo de mantenimiento", settlement_state: "pending", obligation_id: obligationId,
      movement_id: null, created_by: actorId, audited: true,
    }]);
    await assert.rejects(insertExpense(db, 1, requestId, "expense:other", null, movementId), { code: "23505" });
    await assert.rejects(insertExpense(db, 1, otherRequestId, "expense:other", null, movementId, 2099), { code: "23514" });
    await insertExpense(db, 1, otherRequestId, "expense:other", null, movementId);
    assert.deepEqual((await db.query(`
      SELECT settlement_state, movement_id::text FROM admin_occasional_expenses WHERE request_id = $1
    `, [otherRequestId])).rows, [{ settlement_state: "paid", movement_id: movementId }]);
  });

  await t.test("isolates expenses and their links by company", async () => {
    await asCompany(db, 2);
    assert.deepEqual((await db.query("SELECT request_id FROM admin_occasional_expenses")).rows, []);
    await assert.rejects(insertExpense(db, 1, requestId, "expense:repair", obligationId), { code: "42501" });
    await assert.rejects(insertExpense(db, 2, requestId, "expense:repair", obligationId), { code: "23503" });
    await assert.rejects(insertExpense(db, 2, requestId, "expense:repair", null, 10), { code: "23503" });
    await insertExpense(db, 2, requestId, "expense:repair", otherObligationId);
    assert.deepEqual((await db.query("SELECT obligation_id FROM admin_occasional_expenses")).rows, [
      { obligation_id: otherObligationId },
    ]);
    await asCompany(db, "");
    assert.deepEqual((await db.query("SELECT request_id FROM admin_occasional_expenses")).rows, []);
  });

  await t.test("allows one pending instrument per source obligation", async () => {
    await asCompany(db, 1);
    await assert.rejects(insertCheque(db, "101", null), { code: "23514" });
    await assert.rejects(insertCheque(db, "101", obligationId, { sourceType: null }), { code: "23514" });
    await assert.rejects(insertCheque(db, "101", otherObligationId), { code: "23503" });
    await assert.rejects(insertCheque(db, "101", obligationId, { accountId: 2 }), { code: "23503" });
    await assert.rejects(insertCheque(db, "101", obligationId, { createdBy: null }), { code: "42501" });
    await insertCheque(db, "101", obligationId);
    await assert.rejects(insertCheque(db, "102", obligationId, { status: "accepted" }), { code: "23505" });
    await db.exec(`
      UPDATE admin_outgoing_echeqs SET status = 'cancelled', updated_at = now() WHERE cheque_number = '101';
    `);
    await insertCheque(db, "102", obligationId, { status: "accepted" });
    await asCompany(db, 2);
    assert.deepEqual((await db.query("SELECT id FROM admin_outgoing_echeqs")).rows, []);
  });

  await t.test("limits write permissions to appending expenses and settling E-cheqs", async () => {
    await asCompany(db, 1);
    await assert.rejects(db.exec("UPDATE admin_occasional_expenses SET gross_cents = 100"), { code: "42501" });
    await assert.rejects(db.exec("DELETE FROM admin_occasional_expenses"), { code: "42501" });
    await assert.rejects(db.exec("UPDATE admin_outgoing_echeqs SET source_id = NULL"), { code: "42501" });
    await assert.rejects(db.exec("DELETE FROM admin_outgoing_echeqs"), { code: "42501" });
    await assert.rejects(db.exec("TRUNCATE admin_outgoing_echeqs"), { code: "42501" });
    await db.exec(`
      UPDATE admin_outgoing_echeqs SET status = 'cleared', cleared_on = '2026-11-28', updated_at = now()
      WHERE cheque_number = '100';
    `);
    assert.deepEqual((await db.query("SELECT status FROM admin_outgoing_echeqs WHERE cheque_number = '100'")).rows, [
      { status: "cleared" },
    ]);

    for (const role of ["anon", "authenticated", "service_role"]) {
      await db.exec(`SET ROLE ${role}`);
      await assert.rejects(db.query("SELECT request_id FROM admin_occasional_expenses"), { code: "42501" });
      await assert.rejects(db.query("SELECT source_id FROM admin_outgoing_echeqs"), { code: "42501" });
    }
  });
});
