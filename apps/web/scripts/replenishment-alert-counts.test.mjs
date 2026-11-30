import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";

function loadLib(name, dependencies = {}) {
  const filename = new URL(`../src/lib/${name}.ts`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const target = { exports: {} };
  Function("require", "module", "exports", outputText)(
    (id) => dependencies[id] ?? {}, target, target.exports,
  );
  return target.exports;
}

test("alert counts match purchase details across rounded forecasts, coverage, transit and company scopes", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE products (id int, empresa_id int, name text, active boolean, minimum_stock numeric DEFAULT 0,
        supplier_id int, sku text, cost numeric, presentation_units int, replenishment_days int);
      CREATE TABLE suppliers (id int, empresa_id int, display_name text);
      CREATE TABLE sales (id int, empresa_id int, sale_date date, order_status text, status text, source_sheet text);
      CREATE TABLE sale_items (product_id int, empresa_id int, sale_id int, quantity numeric);
      CREATE TABLE stock_movements (product_id int, empresa_id int, movement_type text, quantity numeric);
      CREATE TABLE purchases (id int, empresa_id int, status text, purchase_type text);
      CREATE TABLE purchase_items (purchase_id int, product_id int, empresa_id int, quantity numeric);

      INSERT INTO products (id, empresa_id, name, active, minimum_stock) VALUES
        (1,1,'critical',true,0), (2,1,'high',true,0), (3,1,'medium',true,0), (4,1,'in transit',true,0),
        (5,1,'no demand',true,12), (6,1,'rounds to zero',true,0), (7,1,'inactive',false,0),
        (8,2,'other company',true,0);
      INSERT INTO sales VALUES (1,1,CURRENT_DATE,'entregado',NULL,NULL), (2,2,CURRENT_DATE,'entregado',NULL,NULL);
      INSERT INTO sale_items VALUES
        (1,1,1,50), (2,1,1,50), (3,1,1,50), (4,1,1,50), (6,1,1,0.001), (7,1,1,50), (8,2,2,50);
      INSERT INTO stock_movements VALUES (1,1,'salida_venta',1), (2,1,'entrada_compra',7.04), (3,1,'entrada_compra',7.06);
      INSERT INTO purchases VALUES (1,1,'pendiente','orden'), (2,1,'pendiente','solicitud-compra');
      INSERT INTO purchase_items VALUES (1,4,1,40), (2,1,1,40);
    `);
    const replenishment = loadLib("replenishment-v2", {
      "@/lib/db": { queryWithCompanyContext(companyId, sql, params) {
        assert.deepEqual(params, [companyId]);
        return db.query(sql, params);
      } },
      "@/lib/order-status": loadLib("order-status"),
      "@/lib/sales-source-sql": loadLib("sales-source-sql"),
    });
    const detail = await replenishment.getReplenishmentSuggestions(1);
    const byName = Object.fromEntries(detail.insights.map((item) => [item.name, item]));
    assert.equal(detail.meta.analyzedProducts, 6);
    assert.equal(byName.critical.priority, "critico");
    assert.equal(byName.high.coverDays, 7);
    assert.equal(byName.high.priority, "alto");
    assert.equal(byName.medium.coverDays, 7.1);
    assert.equal(byName.medium.priority, "medio");
    assert.equal(byName["in transit"].suggestedQuantity, 0);
    assert.equal(byName["no demand"].coverDays, null);
    assert.equal(byName["rounds to zero"].forecastDaily, 0);
    assert.deepEqual(detail.items.map((item) => item.name).sort(), ["critical", "high", "medium"]);
    assert.deepEqual(await replenishment.getReplenishmentAlertCounts(1), {
      urgent: detail.items.filter((item) => ["critico", "alto"].includes(item.priority)).length,
      critical: detail.meta.criticalProducts,
    });
    assert.deepEqual(await replenishment.getReplenishmentAlertCounts(2), { urgent: 1, critical: 1 });
    assert.deepEqual(await replenishment.getReplenishmentAlertCounts(3), { urgent: 0, critical: 0 });
  } finally {
    await db.close();
  }
});

test("only an authorized session reads its own company's replenishment totals", async () => {
  const calls = [];
  const notifications = loadLib("operational-notifications", {
    "@/lib/replenishment-v2": { async getReplenishmentAlertCounts(companyId) {
      calls.push(companyId);
      return { urgent: 3, critical: 1 };
    } },
    "@/lib/tasks": { listTasks: async () => ({ personal: [], received: [] }) },
    "@/lib/timezone": { localDateIso: () => "2026-11-30" },
  });
  const snapshot = (companyId, allowed) => notifications.getOperationalNotifications(
    { companyId }, { allowedPermissionKeys: new Set(allowed) },
  );
  assert.deepEqual((await snapshot(9, [])).items, []);
  assert.deepEqual(calls, []);
  const { items } = await snapshot(2, ["compras.ver"]);
  assert.deepEqual(calls, [2]);
  assert.equal(items.length, 1);
  assert.equal(items[0].count, 3);
  assert.equal(items[0].priority, "urgent");
  assert.match(items[0].detail, /^1 producto está/);
});
