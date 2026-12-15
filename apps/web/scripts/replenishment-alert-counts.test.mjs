import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";

function loadLib(name, dependencies = {}, modules = new Map()) {
  const filename = new URL(`../src/lib/${name}.ts`, import.meta.url);
  if (modules.has(filename.href)) return modules.get(filename.href).exports;
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const target = { exports: {} };
  modules.set(filename.href, target);
  Function("require", "module", "exports", outputText)(
    (id) => dependencies[id] ?? (id === "@/lib/timezone" ? {localDateIso:()=>"2026-12-03"} : id.startsWith("@/lib/") ? loadLib(id.slice(6), dependencies, modules) : {}), target, target.exports,
  );
  return target.exports;
}

test("demand recommendations and alerts agree across recurrence, isolated sales, commitments and tenants", async () => {
 const db=new PGlite();
 try {
  await db.exec(`
   CREATE TABLE products(id int,empresa_id int,name text,active bool,minimum_stock numeric DEFAULT 0,supplier_id int,sku text,cost numeric,presentation_units int,replenishment_days int);
   CREATE TABLE suppliers(id int,empresa_id int,display_name text);
   CREATE TABLE sales(id uuid,empresa_id int,client_id int,sale_date date,order_status text,status text,stock_discounted bool DEFAULT false,source_sheet text);
   CREATE TABLE sale_items(product_id int,empresa_id int,sale_id uuid,quantity numeric);
   CREATE TABLE stock_movements(product_id int,empresa_id int,movement_type text,quantity numeric,purchase_id int,movement_date timestamptz);
   CREATE TABLE purchases(id int,empresa_id int,status text,purchase_type text);
   CREATE TABLE purchase_items(purchase_id int,product_id int,empresa_id int,quantity numeric);
   CREATE TABLE sales_internal_documents(sale_id uuid,empresa_id int,class_name text,fiscal bool,stock_adjusted bool,issue_date date,detail_json jsonb,delivery_id uuid,operational_document_id uuid);
   CREATE TABLE delivery_documents(id uuid,empresa_id int,sale_id uuid);
   CREATE TABLE eventos_integracion(empresa_id int,tipo text,datos jsonb,created_at timestamptz);
   INSERT INTO products(id,empresa_id,name,active,cost,presentation_units,replenishment_days) VALUES(1,1,'recurrente',true,10,1,5),(2,1,'aislado',true,10,1,5),(3,1,'compromiso',true,10,1,5),(4,2,'otra empresa',true,10,1,5);
   INSERT INTO sales(id,empresa_id,client_id,sale_date,order_status) VALUES
    ('00000000-0000-0000-0000-000000000001',1,1,'2026-11-05','entregado'),
    ('00000000-0000-0000-0000-000000000002',1,1,'2026-11-15','entregado'),
    ('00000000-0000-0000-0000-000000000003',1,1,'2026-11-25','entregado'),
    ('00000000-0000-0000-0000-000000000004',1,1,'2026-12-01','confirmado');
   INSERT INTO sale_items VALUES(1,1,'00000000-0000-0000-0000-000000000001',30),(1,1,'00000000-0000-0000-0000-000000000002',30),(1,1,'00000000-0000-0000-0000-000000000003',40),(2,1,'00000000-0000-0000-0000-000000000003',1),(3,1,'00000000-0000-0000-0000-000000000004',10);
   INSERT INTO stock_movements VALUES(1,1,'entrada_compra',20,NULL,'2026-09-01'),(2,1,'salida_venta',1,NULL,'2026-12-01');
  `);
  const repl=loadLib("replenishment-v2",{"@/lib/db":{queryWithCompanyContext:(_,sql,params)=>db.query(sql,params)}});
  const detail=await repl.getReplenishmentSuggestions(1);
  const byName=Object.fromEntries(detail.insights.map(i=>[i.name,i]));
  assert.equal(byName.recurrente.suggestedQuantity,100);
  assert.equal(byName.aislado.suggestedQuantity,0);
  assert.equal(byName.compromiso.suggestedQuantity,10);
  assert.equal(byName.compromiso.priority,'critico');
  assert.equal(byName.recurrente.orders90,3);
  assert.deepEqual(await repl.getReplenishmentAlertCounts(1),{urgent:detail.items.filter(i=>['critico','alto'].includes(i.priority)).length,critical:detail.meta.criticalProducts});
  assert.deepEqual(await repl.getReplenishmentAlertCounts(2),{urgent:0,critical:0});
  // A fiscal credit without an operational return does not erase consumption.
  await db.exec(`INSERT INTO sales_internal_documents(sale_id,empresa_id,class_name,fiscal,stock_adjusted,issue_date,detail_json) VALUES('00000000-0000-0000-0000-000000000001',1,'NC',true,false,'2026-12-01','[{"id":"1","quantity":30}]');`);
  assert.equal((await repl.getReplenishmentSuggestions(1)).insights.find(i=>i.productId==='1').sold30,100);
  await db.exec(`INSERT INTO sales_internal_documents(sale_id,empresa_id,class_name,fiscal,stock_adjusted,issue_date,detail_json) VALUES('00000000-0000-0000-0000-000000000003',1,'NC',false,true,'2026-12-02','[{"id":"1","quantity":10}]');`);
  assert.equal((await repl.getReplenishmentSuggestions(1)).insights.find(i=>i.productId==='1').sold30,90);
  await db.exec(`INSERT INTO delivery_documents VALUES('00000000-0000-0000-0000-000000000099',1,'00000000-0000-0000-0000-000000000002');
    INSERT INTO sales_internal_documents(sale_id,empresa_id,class_name,fiscal,stock_adjusted,issue_date,detail_json,delivery_id) VALUES(NULL,1,'NC',false,true,'2026-12-02','[{"id":"1","quantity":5}]','00000000-0000-0000-0000-000000000099');`);
  assert.equal((await repl.getReplenishmentSuggestions(1)).insights.find(i=>i.productId==='1').sold30,85);
  await db.exec(`INSERT INTO eventos_integracion VALUES(1,'pedido.entregado','{"id":"00000000-0000-0000-0000-000000000001"}','2026-12-05');`);
  assert.equal((await repl.getReplenishmentSuggestions(1)).insights.find(i=>i.productId==='1').sold30,55);
 } finally {await db.close();}
});

test("only an authorized session reads its own company's replenishment totals", async () => {
  const calls = [];
  const notifications = loadLib("operational-notifications", {
    "@/lib/customer-reputation": { vendorReputationAlerts: async () => [] },
    "@/lib/collections": { listSalesToCollect: async () => [] },
    "@/lib/crm": { getVendorClients: async () => ({ groups: {} }), getVendorQuotes: async () => ({ buckets: {} }) },
    "@/lib/crm-missions": { buildCrmMissions: () => [] },
    "@/lib/db": { queryWithCompanyContext: async () => ({ rows: [] }) },
    "@/lib/format": { formatCurrency: String },
    "@/lib/leads": { getLeadFollowupAgenda: async () => [] },
    "@/lib/order-status": { normalizedOrderStatusSql: () => "'cargado'" },
    "@/lib/price-list-followups": { getPriceListFollowupSignals: async () => [] },
    "@/lib/replenishment-v2": { async getReplenishmentAlertCounts(companyId) {
      calls.push(companyId);
      return { urgent: 3, critical: 1 };
    } },
    "@/lib/sales-missions": { getSalesMissionStates: async () => ({}) },
    "@/lib/sales-source-sql": { canonicalSalesSourceSql: () => "TRUE" },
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
