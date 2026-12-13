import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { importMonthlyCostSource } from "../src/lib/monthly-cost-erp-domain.ts";
import {
  createOccasionalExpense,
  instrumentObligationWithEcheq,
} from "../src/lib/administration-daily-core.ts";
import { payCostObligation } from "../src/lib/cost-obligations-core.ts";

const require = createRequire(import.meta.url);
const lib = new URL("../src/lib/", import.meta.url);
const migrations = new URL("../../../supabase/migrations/", import.meta.url);
const actor = "11111111-1111-4111-8111-111111111111";
const today = "2026-11-24";
const month = "2026-11";
const period = { kind: "month", key: month };
const manual = "10000000-0000-4000-8000-000000000001";

function readers(db) {
  const modules = new Map();
  const client = { query: (sql, params) => db.query(sql, params), release() {} };
  function load(name) {
    if (modules.has(name)) return modules.get(name).exports;
    const compiled = { exports: {} };
    modules.set(name, compiled);
    const file = new URL(name + ".ts", lib);
    const js = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    Function(
      "require",
      "module",
      "exports",
      js,
    )(
      (path) => {
        if (path === "pg")
          return {
            Pool: class {
              async connect() {
                return client;
              }
            },
          };
        if (path === "@/lib/env") return { envValue: () => "", getDatabaseEnv: () => ({}) };
        if (path.startsWith("@/lib/") || path.startsWith("./"))
          return load(path.replace(/^(@\/lib\/|\.\/)/, "").replace(/\.ts$/, ""));
        return require(path);
      },
      compiled,
      compiled.exports,
    );
    return compiled.exports;
  }
  return { ...load("administration-daily-read"), db: load("db") };
}

async function fixture(db) {
  await db.exec(obligationFixtureSql);
  for (const suffix of [
    "harden_node_runtime_tenant_isolation",
    "outgoing_echeqs",
    "monthly_cost_obligations",
    "administration_payment_lifecycle",
    "administration_daily_workspace",
    "administration_treasury_account_metadata",
  ]) {
    const filename = readdirSync(migrations).find((f) => f.endsWith("_" + suffix + ".sql"));
    await db.exec(readFileSync(new URL(filename, migrations), "utf8"));
  }
  await db.exec(`
    ALTER TABLE profiles ADD full_name text, ADD username text;
    ALTER TABLE admin_sueldos_config ADD employee_name text, ADD activo boolean DEFAULT true,
      ADD sueldo_mensual numeric DEFAULT 50, ADD aguinaldo_aplica boolean DEFAULT false, ADD cargas_pct numeric DEFAULT 0;
    ALTER TABLE admin_monthly_cost_ledger ADD source_snapshot jsonb;
    CREATE TABLE sales(id uuid,empresa_id bigint,sale_date date,order_status text,status text,source_sheet text,
      fiscal_status text,cae text,fiscal_receipt_type int,receipt_type int,vat_rate numeric,total_amount numeric,
      source_net_amount numeric,source_cost_amount numeric);
    CREATE TABLE sale_items(empresa_id bigint,sale_id uuid,product_id uuid,quantity numeric,unit_cost_snapshot numeric);
    CREATE TABLE sales_internal_documents(empresa_id bigint,sale_id uuid,issue_date date,amount numeric,class_name text,
      fiscal boolean,operational_document_id uuid,detail_json jsonb);
    CREATE TABLE products(empresa_id bigint,id uuid,cost numeric,active boolean);
    CREATE TABLE stock_movements(empresa_id bigint,product_id uuid,movement_type text,quantity numeric);
    CREATE TABLE current_account_movements(empresa_id bigint,entity_type text,sale_id uuid,debit numeric,credit numeric);
    CREATE TABLE payments(empresa_id bigint,id uuid PRIMARY KEY,payment_date date,amount numeric,entity_type text,status text,reference text);
    CREATE TABLE purchases(id uuid,empresa_id bigint,purchase_date date,due_date date,supplier_id uuid,description text,
      total_amount numeric,paid_amount numeric,status text,created_at timestamptz);
    CREATE TABLE suppliers(id uuid,empresa_id bigint,display_name text);
    CREATE TABLE app_solicitudes(empresa_id bigint,estado text,metadata jsonb,monto numeric);
    CREATE TABLE admin_supplier_payment_operations(empresa_id bigint,purchase_id uuid,amount_cents bigint,paid_cents bigint,intent text,due_date date);
    CREATE TABLE costos_operativos(id bigint,empresa_id bigint,concepto text,fecha date,monto numeric,categoria text,active boolean,start_month date,duration_months int);
    CREATE TABLE admin_operating_cost_month_status(empresa_id bigint,cost_id bigint,month date,included boolean);
    CREATE TABLE admin_obligaciones_fiscales(id bigint,empresa_id bigint,impuesto text,periodo date,monto_estimado numeric,vencimiento date,estado text);
    CREATE TABLE admin_bank_accounts(id bigint,empresa_id bigint,activo boolean);
    CREATE TABLE admin_bank_statement_lines(id bigint,empresa_id bigint,status text,fecha date,amount numeric,created_at timestamptz);
    CREATE TABLE admin_bank_reconciliation_matches(empresa_id bigint,statement_line_id bigint,matched_amount numeric,status text);
    CREATE TABLE admin_echeqs(empresa_id bigint,id bigint,payment_id uuid,amount numeric,cheque_number text,received_from text,received_from_cuit text,issuer text,issuer_cuit text,due_date date,status text,notes text);
    INSERT INTO sales(id,empresa_id,sale_date,order_status,total_amount,source_cost_amount) VALUES
      (gen_random_uuid(),1,'2026-11-03','entregado',500,100),(gen_random_uuid(),1,'2026-10-03','entregado',300,100),
      (gen_random_uuid(),1,'2026-11-03','cancelado',99999,1),(gen_random_uuid(),2,'2026-11-03','entregado',99999,1);
    INSERT INTO products VALUES(1,'00000000-0000-4000-8000-000000000012',10,true);
    INSERT INTO stock_movements SELECT 1,id,'entrada_compra',4 FROM products;
    INSERT INTO current_account_movements VALUES(1,'cliente',null,300,0),(2,'cliente',null,999,0);
    INSERT INTO purchases VALUES(gen_random_uuid(),1,'2026-11-01','2026-11-24',null,'Mercadería',30,10,'recibida',now());
    INSERT INTO admin_obligaciones_fiscales VALUES(1,1,'Tasa', '2026-11-01',7,'2026-12-01','pendiente');
    INSERT INTO costos_operativos VALUES(8,1,'Servicio','2026-11-28',5,'servicio',true,'2026-12-01',1);
    UPDATE admin_treasury_accounts SET currency='USD' WHERE id=4;
    INSERT INTO admin_treasury_reconciliations(empresa_id,account_id,statement_date,statement_balance,reconciled_at)
      VALUES(1,1,'2026-11-01',1000,'2026-11-01'),(1,4,'2026-11-01',100,'2026-11-01'),(2,2,'2026-11-01',9999,'2026-11-01');
    INSERT INTO admin_treasury_movements(empresa_id,account_id,movement_date,direction,amount,concept,source_type)
      VALUES(1,1,'2026-11-10','inflow',200,'Cobro','customer_payment'),(1,1,'2026-12-20','inflow',999,'Futuro','manual');
    INSERT INTO admin_cost_obligations(id,empresa_id,cost_id,month,concept,amount_cents,due_date,source_revision)
      VALUES('${manual}',1,'expense:new:ajuste','2026-11','Otra obligación',8000,'2026-11-22',0);
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO starlim_app;
  `);
  const source = {
    companyId: 1,
    capturedAt: today,
    baselineMonth: month,
    salaries: [{ id: "9", name: "Empleado", active: true, bonus: false, chargesPercent: 0, monthly: 50 }],
    expenses: [],
    decisions: [],
  };
  await db.query("UPDATE admin_monthly_cost_ledger SET state=$1,source_snapshot=$2", [
    JSON.stringify(importMonthlyCostSource(source)),
    JSON.stringify(source),
  ]);
  await db.exec("SET ROLE starlim_app");
  await db.query("SELECT set_config('app.current_empresa_id','1',false)");
  const base = {
    date: today,
    concept: "Reparación",
    detail: "Arreglo del equipo",
    grossCents: 12100,
    vatRate: 21,
  };
  await db.transaction((tx) =>
    createOccasionalExpense(
      tx,
      1,
      actor,
      {
        ...base,
        requestId: crypto.randomUUID(),
        vatRecoverable: true,
        settlementMode: "paid",
        accountId: "1",
      },
      today,
    ),
  );
  const pending = await db.transaction((tx) =>
    createOccasionalExpense(
      tx,
      1,
      actor,
      {
        ...base,
        requestId: crypto.randomUUID(),
        vatRecoverable: false,
        settlementMode: "pending",
        dueDate: "2026-11-23",
      },
      today,
    ),
  );
  await db.transaction((tx) =>
    payCostObligation(
      tx,
      1,
      actor,
      {
        requestId: crypto.randomUUID(),
        obligationId: pending.obligationId,
        accountId: "1",
        amountCents: 2100,
        expectedPaidCents: 0,
        date: today,
      },
      today,
    ),
  );
  const cheque = await db.transaction((tx) =>
    instrumentObligationWithEcheq(
      tx,
      1,
      actor,
      {
        requestId: crypto.randomUUID(),
        obligationId: manual,
        accountId: "1",
        expectedPaidCents: 0,
        chequeNumber: "1122",
        beneficiary: "Taller",
        dueDate: "2026-11-25",
      },
      today,
    ),
  );
  return cheque.id;
}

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
    assert.deepEqual([debts.total, debts.overdue, debts.dueToday, debts.dueSevenDays], [262, 100, 20, 142]);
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
      overview.foreignBalances.map((g) => [g.currency, g.balance]),
      [["USD", 100]],
    );
    assert.equal(overview.estimatedObligations, 62);
    assert.ok(overview.priorities.every((item) => item.href.startsWith("/") && item.sourceLabel));
    assert.equal(overview.priorities[0].kind, "overdue");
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
    INSERT INTO admin_obligaciones_fiscales VALUES(22,1,'A determinar','2026-11-01',null,'2026-11-24','revisar');
    INSERT INTO payments VALUES(1,'00000000-0000-4000-8000-000000000044','2026-11-03',90,'cliente','registrado','R1');
    INSERT INTO admin_echeqs(empresa_id,id,payment_id,amount) VALUES(1,34,'00000000-0000-4000-8000-000000000044',80);`);
      await db.exec("SET ROLE starlim_app");
      const unknownTax = await api.readUnifiedObligations(1, today);
      assert.deepEqual([unknownTax.total, unknownTax.dueToday], [null, null]);
      assert.equal(unknownTax.rows.find((r) => r.id === "22").balance, null);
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
      assert.ok(issues.sources.obligations.includes("month=2026-10"));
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
