import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { applyMonthlyCostCommand, importMonthlyCostSource } from "../src/lib/monthly-cost-erp-domain.ts";
import {
  createOccasionalExpense,
  instrumentObligationWithEcheq,
} from "../src/lib/administration-daily-core.ts";
import { cancelCostObligation, payCostObligation, readCostObligations } from "../src/lib/cost-obligations-core.ts";
import { confirmSalaryObligation } from "../src/lib/salary-obligations.ts";
import { createContract, materializeDueContractInstallments } from "../src/lib/administration-contracts.ts";
import { readSupplierPayments } from "../src/lib/supplier-payments-core.ts";

const require = createRequire(import.meta.url);
const lib = new URL("../src/lib/", import.meta.url);
const src = new URL("../src/", import.meta.url);
const migrations = new URL("../../../supabase/migrations/", import.meta.url);
const actor = "11111111-1111-4111-8111-111111111111";
const today = "2026-11-24";
const month = "2026-11";
const period = { kind: "month", key: month };
const manual = "10000000-0000-4000-8000-000000000001";

function readers(db, substitutes = new Map()) {
  const modules = new Map();
  const queries = [];
  const client = { query: (sql, params) => { queries.push(sql); return db.query(sql, params); }, release() {} };
  function load(name, directory = lib) {
    const extension = /\.(ts|tsx)$/.test(name) ? "" : ".ts";
    const candidate = new URL(name + extension, directory);
    const file = [candidate, new URL(name + ".tsx", directory), new URL(name + "/index.ts", directory)]
      .find(path => existsSync(path));
    assert.ok(file, `Expected module ${name}`);
    if (modules.has(file.href)) return modules.get(file.href).exports;
    const compiled = { exports: {} };
    modules.set(file.href, compiled);
    const js = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    Function(
      "require",
      "module",
      "exports",
      js,
    )(
      (path) => {
        if (substitutes.has(path)) return substitutes.get(path);
        if (path === "pg")
          return {
            Pool: class {
              async connect() {
                return client;
              }
            },
          };
        if (path === "@/lib/env") return { envValue: () => "", getDatabaseEnv: () => ({}) };
        if (path.startsWith("@/")) return load(path.slice(2), src);
        if (path.startsWith(".")) return load(path, new URL("./", file));
        return require(path);
      },
      compiled,
      compiled.exports,
    );
    return compiled.exports;
  }
  return {
    ...load("administration-daily-read"),
    metrics: load("admin-metrics"),
    scheduledCosts: load("profitability").listScheduledOperatingCosts,
    finance: load("finance"),
    closure: load("administration-closure"),
    costLedger: load("monthly-cost-aggregates"),
    audit: load("audit"),
    legacyCostLedger: load("monthly-cost-ledger"),
    costPayments: load("cost-obligations-read"),
    queries,
    db: load("db"),
    customerAccounts: load("customer-accounts").listOpenCustomerAccounts,
    app: (name) => load(`app/${name}`, src),
  };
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
    CREATE TABLE clients(id uuid PRIMARY KEY,empresa_id bigint,display_name text,seller_name text,tax_id text,payment_term_days int);
    ALTER TABLE sales ADD client_id uuid, ADD source_payment_term_days int, ADD payment_condition text, ADD created_at timestamptz DEFAULT now();
    CREATE TABLE current_account_movements(empresa_id bigint,entity_type text,sale_id uuid,debit numeric(14,2),credit numeric(14,2),
      client_id uuid REFERENCES clients(id),entity_name text,movement_date date DEFAULT DATE '2026-11-24');
    CREATE TABLE payments(empresa_id bigint,id uuid PRIMARY KEY,payment_date date,amount numeric,entity_type text,status text,reference text);
    CREATE TABLE purchases(id uuid PRIMARY KEY,empresa_id bigint,purchase_date date,due_date date,supplier_id uuid,description text,
      total_amount numeric(16,2),paid_amount numeric(16,2),status text,created_at timestamptz,purchase_number text);
    CREATE TABLE suppliers(id uuid,empresa_id bigint,display_name text);
    CREATE TABLE app_solicitudes(empresa_id bigint,estado text,metadata jsonb,monto numeric);
    CREATE TABLE costos_operativos(id bigint,empresa_id bigint,concepto text,fecha date,monto numeric(14,2),categoria text,active boolean,start_month date,duration_months int,cost_type text DEFAULT 'fijo');
    CREATE TABLE admin_operating_cost_month_status(empresa_id bigint,cost_id bigint,month date,included boolean);
    CREATE TABLE admin_obligaciones_fiscales(id bigserial PRIMARY KEY,empresa_id bigint NOT NULL DEFAULT 1,impuesto text NOT NULL,
      periodo date NOT NULL,vencimiento date NOT NULL,monto_estimado numeric(14,2) NOT NULL DEFAULT 0,
      estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','pagado','vencido','revisar')));
    CREATE TABLE admin_bank_accounts(id bigint,empresa_id bigint,activo boolean);
    CREATE TABLE admin_bank_statement_lines(id bigint,empresa_id bigint,status text,fecha date,amount numeric,created_at timestamptz);
    CREATE TABLE admin_bank_reconciliation_matches(empresa_id bigint,statement_line_id bigint,matched_amount numeric,status text);
    CREATE TABLE admin_echeqs(empresa_id bigint,id bigint,payment_id uuid,amount numeric,cheque_number text,received_from text,received_from_cuit text,issuer text,issuer_cuit text,due_date date,status text,notes text);
    INSERT INTO sales(id,empresa_id,sale_date,order_status,total_amount,source_cost_amount) VALUES
      (gen_random_uuid(),1,'2026-11-03','entregado',500,100),(gen_random_uuid(),1,'2026-10-03','entregado',300,100),
      (gen_random_uuid(),1,'2026-11-03','cancelado',99999,1),(gen_random_uuid(),2,'2026-11-03','entregado',99999,1);
    INSERT INTO products VALUES(1,'00000000-0000-4000-8000-000000000012',10,true);
    INSERT INTO stock_movements SELECT 1,id,'entrada_compra',4 FROM products;
    INSERT INTO clients VALUES('a0000000-0000-4000-8000-000000000001',1,'Deudor',null,null,0),('a0000000-0000-4000-8000-000000000002',1,'Acreedor',null,null,0);
    INSERT INTO current_account_movements VALUES(1,'cliente',null,300,0,'a0000000-0000-4000-8000-000000000001'),(2,'cliente',null,999,0,null);
    INSERT INTO purchases VALUES(gen_random_uuid(),1,'2026-11-01','2026-11-24',null,'Mercadería',30,10,'recibida',now());
    INSERT INTO admin_obligaciones_fiscales VALUES(1,1,'Tasa', '2026-11-01','2026-12-01',7,'pendiente');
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
  await db.exec(readFileSync(new URL("20261125184912_unified_supplier_payments.sql", migrations), "utf8"));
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

test("USD contract debt stays separate in both obligation readers and the payment action enforces matching accounts", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);
  await db.exec("RESET ROLE");
  for (const suffix of ["administration_contracts_supplier_echeqs", "contract_installment_corrections"]) {
    const file = readdirSync(migrations).find(name => name.endsWith("_" + suffix + ".sql"));
    await db.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  await db.exec("SET ROLE starlim_app");
  const session = { companyId: 1, userId: actor };
  const grants = new Set(["payables.write", "treasury.write"]);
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
    await materializeDueContractInstallments(tx, 1, actor, today);
  });
  const after = await api.readUnifiedObligations(1, today);
  const debt = after.rows.find(row => row.beneficiary.includes("Alquiler USD"));
  assert.equal(debt.currency, "USD");
  assert.equal(after.total, before.total);
  assert.equal(after.byCurrency.find(entry => entry.currency === "USD").balance, 140);
  const payable = await api.metrics.getAccountsPayable(1, today, await readCostObligations(db, 1));
  assert.equal(payable.meta.total, before.total);
  assert.equal(payable.meta.byCurrency.find(entry => entry.currency === "USD").balance, 140);
  await t.test("Obligations page passes active tenant accounts to the USD contract payment panel only with write access", async () => {
    const Page = api.app("administration/obligations/page").default;
    const page = () => Page({ searchParams: Promise.resolve({ month, beneficiary: "Alquiler USD" }) });
    const workspace = await page();
    assert.deepEqual(workspace.props.accounts.map(({ id, currency }) => [id, currency]), [["1", "ARS"], ["4", "USD"]]);
    const html = renderToStaticMarkup(workspace);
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
  await t.test("a pre-ledger database still protects explicitly named salaries", async () => {
    await db.exec("RESET ROLE; ALTER TABLE admin_monthly_cost_ledger RENAME TO unavailable; SET ROLE starlim_app");
    try {
      await verifyReaders(["Sueldo Luz", "Salario Luz Ruiz"], { expectCanonicalSalary: false });
    } finally {
      await db.exec("RESET ROLE; ALTER TABLE unavailable RENAME TO admin_monthly_cost_ledger; SET ROLE starlim_app");
    }
  });
  await t.test("recorded expense IDs survive renamed or missing sources and are scoped to the tenant", async () => {
    await db.exec(`RESET ROLE;
      UPDATE costos_operativos SET concepto='Cuota mensual' WHERE id=910 AND empresa_id=1;
      DELETE FROM costos_operativos WHERE id=911 AND empresa_id=1;
      SET ROLE starlim_app;`);
    api.db.clearReadQueryCache();
    await verifyReaders(["Cuota mensual"]);
    const other = await api.metrics.getAccountsPayable(2, today, [], { includeSalaries: false });
    assert.equal(other.data.find(({ concept }) => concept === "Internet")?.total, 50);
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
    assert.deepEqual([debts.total, debts.overdue, debts.dueToday, debts.dueSevenDays], [212, 100, 20, 92]);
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
      [1008, 300, 40, 212, 1136, 129],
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
        ["accepted", 212, 0],
        ["cleared", 132, 0],
        ["cancelled", 212, 80],
        ["returned", 212, 80],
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
      ["cancelled", "closed", 0, 132],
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


test("projected salaries count toward estimated amounts until confirmation creates the only debt", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await fixture(db);
  const api = readers(db);

  const before = await api.readUnifiedObligations(1, today);
  const beforeOverview = await api.readAdministrationOverview(1, month, today);
  const [estimate] = before.rows.filter((row) => row.kind === "salary");
  assert.deepEqual([estimate.source, estimate.estimated, estimate.balance, estimate.bucket, estimate.dueDate], ["sueldo", true, 50, "estimate", "2026-12-01"]);
  assert.deepEqual([before.total, before.dueSevenDays, before.estimated, beforeOverview.patrimony], [212, 92, 62, 1136]);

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
});

test("closure and the shared payables reader count only confirmed salary in peso debt", async (t) => {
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
  assert.deepEqual(before.meta.byCurrency, [{ currency: "ARS", balance: 212 }, { currency: "USD", balance: 30 }]);
  assert.deepEqual([beforeClosure.payables, beforeClosure.observableEquity], [212, 1136]);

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
