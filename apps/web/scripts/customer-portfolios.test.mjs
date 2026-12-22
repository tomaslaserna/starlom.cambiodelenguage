import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";

const require = createRequire(import.meta.url);
const source = path => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, aliases = {}) {
  const compiled = ts.transpileModule(source(path), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const m = { exports: {} };
  Function("require", "module", "exports", compiled)(name => aliases[name] ?? require(name), m, m.exports);
  return m.exports;
}
const segments = load("../src/lib/customer-segments.ts");
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
const management = load("../src/lib/catalog-management.ts", {
  "@/lib/stock-balance-sql": {}, "@/lib/api-response": { ApiError },
  "@/lib/customer-segments": segments, "@/lib/db": {},
  "@/lib/order-pricing": {}, "@/lib/pagination": {}, "@/lib/receipt-types": load("../src/lib/receipt-types.ts"),
  "@/lib/customer-receipt-types": {},
  "@/lib/request-body": load("../src/lib/request-body.ts", { "@/lib/api-response": { ApiError } }),
});

test("portfolio is explicit and does not change when only the customer's price list changes", () => {
  const parse = (body, defaults) => management.customerInputFromBody({ receiptType: "Remito", ...body }, defaults);
  assert.equal(parse({ name: "Persona", priceList: " MINORISTA " }).portfolio, "minorista");
  assert.equal(parse({ name: "Empresa", priceList: "L2 - ANCLA" }).portfolio, "mayorista");
  assert.equal(parse({ name: "Persona", priceList: "L2 - ANCLA", portfolio: "minorista" }).portfolio, "minorista");
  assert.equal(parse({ name: "Persona", priceList: "L1 - VOLUMEN" }, { portfolio: "minorista" }).portfolio, "minorista");
  assert.equal(parse({ name: "Persona", portfolio: " MAYORISTA " }).portfolio, "mayorista");
  for (const portfolio of ["", "todos", "minoristas", "DROP TABLE clients"]) {
    assert.throws(() => parse({ name: "Persona", portfolio }), error => error.status === 400);
  }
});

test("migration retains customer IDs, bootstraps existing Minorista lists and is rerunnable without reclassifying", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE clients (id uuid PRIMARY KEY, empresa_id bigint, display_name text, price_list_name text);
      INSERT INTO clients VALUES
      ('00000000-0000-4000-8000-000000000001',1,'Retail',' Minorista '),
      ('00000000-0000-4000-8000-000000000002',1,'Wholesale','L2 - ANCLA'),
      ('00000000-0000-4000-8000-000000000003',2,'Other company',NULL);`);
    const migration = source("../../../supabase/migrations/20261222194201_customer_portfolios.sql");
    await db.exec(migration);
    assert.deepEqual((await db.query("SELECT portfolio FROM clients ORDER BY id")).rows.map(r => r.portfolio), ["minorista", "mayorista", "mayorista"]);
    await db.exec("UPDATE clients SET portfolio='minorista' WHERE display_name='Wholesale'");
    await db.exec(migration);
    assert.equal((await db.query("SELECT portfolio FROM clients WHERE display_name='Wholesale'")).rows[0].portfolio, "minorista");
    assert.equal((await db.query("SELECT count(*)::int n FROM clients")).rows[0].n, 3);
    await assert.rejects(db.exec("UPDATE clients SET portfolio='otros'"), /clients_portfolio_check/);
  } finally { await db.close(); }
});

test("directory filters, pagination and metrics respect portfolio, company and seller scope; omitted portfolio still returns both", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE clients (id uuid PRIMARY KEY, empresa_id bigint, display_name text, legal_name text, tax_id text,
      phone text, external_code text, fiscal_condition text, locality text, province text, price_list_name text,
      receipt_type text, active boolean, seller_name text, payment_term_days int, address text, notes text,
      business_segment text, business_segment_suggested text, business_segment_confidence numeric, portfolio text);
      CREATE TABLE sales (empresa_id bigint,client_id uuid,sale_date date);
      INSERT INTO clients(id,empresa_id,display_name,active,portfolio) VALUES
      ('00000000-0000-4000-8000-000000000001',1,'A Minorista',true,'minorista'),
      ('00000000-0000-4000-8000-000000000002',1,'B Mayorista',true,'mayorista'),
      ('00000000-0000-4000-8000-000000000003',1,'C Minorista',true,'minorista'),
      ('00000000-0000-4000-8000-000000000004',2,'Other Minorista',true,'minorista');`);
    const query = (_company, sql, params) => db.query(sql, params);
    const catalog = load("../src/lib/catalog.ts", {
      "@/lib/price-list-assortment": {}, "@/lib/stock-balance-sql": { stockMovementDeltaSql: () => "0" },
      "@/lib/db": { queryWithCompanyContext: query },
      "@/lib/pagination": { parsePagination: input => ({ page: Number(input.page) || 1, pageSize: 1, offset: (Number(input.page) || 1) - 1 }) },
      "@/lib/product-pricing-sql": {}, "@/lib/storage": {}, "@/lib/product-profit": {},
    });
    const retail = await catalog.listCustomers({ companyId: 1, portfolio: "minorista" });
    assert.equal(retail.meta.total, 2);
    assert.equal(retail.data[0].name, "A Minorista");
    assert.equal((await catalog.listCustomers({ companyId: 1, portfolio: "minorista", page: "2" })).data[0].name, "C Minorista");
    assert.equal((await catalog.listCustomers({ companyId: 1, portfolio: "mayorista" })).meta.total, 1);
    assert.equal((await catalog.listCustomers({ companyId: 1, portfolio: "minorista", query: "Mayorista" })).meta.total, 0);
    assert.equal((await catalog.listCustomers({ companyId: 1, portfolio: "minorista", customerIds: [] })).meta.total, 0);
    assert.equal((await catalog.listCustomers({ companyId: 1 })).meta.total, 3);
    const activity = load("../src/lib/customer-database-stats.ts", {
      "@/lib/db": { queryWithCompanyContext: query }, "@/lib/order-status": { normalizedOrderStatusSql: () => "'entregado'" },
      "@/lib/sales-source-sql": { canonicalSalesSourceSql: () => "true" }, "@/lib/timezone": { localDateIso: () => "2026-12-22" },
      "@/lib/customer-rhythm": { CUSTOMER_COMMERCIAL_STATES: ["sin_historial"], classifyCustomerActivity: () => ({ state: "sin_historial" }) },
    });
    const summary = await activity.getCustomerDatabaseActivity(1, null, "2026-12-22", { portfolio: "minorista" });
    assert.equal(summary.stats.total, 2);
    assert.equal(summary.stats.commercial.sin_historial, 2);
    assert.equal((await activity.getCustomerDatabaseActivity(1, [], "2026-12-22", { portfolio: "minorista" })).stats.total, 0);
  } finally { await db.close(); }
});

test("order customer selectors keep both portfolios and updates preserve portfolio when omitted", () => {
  const orders = source("../src/lib/orders.ts");
  const form = orders.slice(orders.indexOf("export async function getOrderFormData"));
  assert.match(form, /FROM clients\s+WHERE empresa_id = \$1\s+ORDER BY/);
  const getCustomer = orders.slice(orders.indexOf("async function getOrderCustomer"), orders.indexOf("export async function resolveOrderCommercialSeller"));
  assert.doesNotMatch(getCustomer, /portfolio\s*=/);
  for (const path of ["../src/app/api/customers/[id]/route.ts", "../src/app/customers/actions.ts"]) {
    assert.match(source(path), /portfolio: current\.portfolio/);
  }
});

test("actual create/update SQL persists and moves a single customer without changing identity or pricing", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE clients (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), empresa_id bigint, display_name text,
      legal_name text,tax_id text,fiscal_condition text,phone text,address text,locality text,province text,
      price_list_name text,active boolean,seller_name text,receipt_type text,notes text,assigned_seller text,
      business_segment text,business_segment_reviewed_at timestamptz,origin_seller_id uuid,assigned_seller_id uuid,
      origin_seller_assigned_at timestamptz,portfolio text,updated_at timestamptz,external_code text,
      business_segment_suggested text,business_segment_confidence numeric,payment_term_days int);`);
    const query = async (sql, params) => {
      if (sql.includes("SELECT nombre FROM listas_precio")) return { rows: [{ nombre: "MINORISTA" }, { nombre: "L1 - VOLUMEN" }] };
      if (sql.includes("SELECT requested.name")) return { rows: [{ requested_name: "Matias", id: "00000000-0000-4000-8000-000000000009" }] };
      return db.query(sql, params);
    };
    const api = load("../src/lib/catalog-management.ts", {
      "@/lib/stock-balance-sql": {}, "@/lib/api-response": { ApiError }, "@/lib/customer-segments": segments,
      "@/lib/db": { queryWithCompanyContext: (_company, sql, params) => query(sql, params), clearReadQueryCache: () => {} },
      "@/lib/order-pricing": { resolvePriceListName: name => name }, "@/lib/pagination": {},
      "@/lib/receipt-types": load("../src/lib/receipt-types.ts"), "@/lib/customer-receipt-types": {},
      "@/lib/request-body": load("../src/lib/request-body.ts", { "@/lib/api-response": { ApiError } }),
    });
    const input = api.customerInputFromBody({ name: "Persona", businessName: "Persona", taxId: "12345678", vatCondition: "Consumidor Final",
      phone: "3511111111", address: "Calle 1", city: "Cordoba", province: "Cordoba", priceList: "MINORISTA",
      receiptType: "Remito", seller: "Matias", assignedSeller: "Matias", businessSegment: "Otro", portfolio: "minorista" });
    const created = await api.createCustomerWithClient(1, input, { query });
    assert.equal((await api.getCustomer(1, created.id)).portfolio, "minorista");
    const moved = await api.updateCustomer(1, created.id, { ...input, portfolio: "mayorista" });
    assert.equal(moved.portfolio, "mayorista");
    assert.equal(moved.priceList, "MINORISTA");
    const { portfolio, ...legacyUpdate } = { ...input, priceList: "L1 - VOLUMEN" };
    void portfolio;
    const repriced = await api.updateCustomer(1, created.id, legacyUpdate);
    assert.equal(repriced.portfolio, "mayorista");
    assert.equal(repriced.id, created.id);
    assert.equal((await db.query("SELECT count(*)::int n FROM clients")).rows[0].n, 1);
    await assert.rejects(api.updateCustomer(2, created.id, input), error => error.status === 404);
  } finally { await db.close(); }
});
