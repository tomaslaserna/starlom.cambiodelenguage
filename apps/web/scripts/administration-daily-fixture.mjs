import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";
import { importMonthlyCostSource } from "../src/lib/monthly-cost-erp-domain.ts";
import {
  createOccasionalExpense,
  instrumentObligationWithEcheq,
} from "../src/lib/administration-daily-core.ts";
import { payCostObligation } from "../src/lib/cost-obligations-core.ts";

const require = createRequire(import.meta.url);
const lib = new URL("../src/lib/", import.meta.url);
const src = new URL("../src/", import.meta.url);
const migrations = new URL("../../../supabase/migrations/", import.meta.url);
const actor = "11111111-1111-4111-8111-111111111111";
const today = "2026-11-24";
const month = "2026-11";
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
    breakEven: load("profitability").getBreakEvenStatus,
    scheduledCosts: load("profitability").listScheduledOperatingCosts,
    finance: load("finance"),
    readOutgoingEcheqs: load("outgoing-echeqs-read").readOutgoingEcheqs,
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

export async function contractFixture(db) {
  await fixture(db);
  await db.exec("RESET ROLE");
  for (const suffix of ["administration_contracts_supplier_echeqs", "contract_installment_corrections"]) {
    const file = readdirSync(migrations).find(name => name.endsWith("_" + suffix + ".sql"));
    await db.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  await db.exec("SET ROLE starlim_app");
}

export { actor, fixture, manual, month, readers, today };
