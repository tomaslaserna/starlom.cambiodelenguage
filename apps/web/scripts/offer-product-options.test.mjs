import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";

function loadLibrary(name, dependencies = {}) {
  const source = readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", compiled)(
    (id) => dependencies[id] ?? (id === "@/lib/stock-balance-sql" ? loadLibrary("stock-balance-sql", {"@/lib/order-status": loadLibrary("order-status")}) : {}), compiledModule, compiledModule.exports,
  );
  return compiledModule.exports;
}

test("offers read only active company products with stock net of open reservations", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE products(id int, empresa_id int, sku text, category_code text, name text, active bool);
    CREATE TABLE stock_movements(product_id int, empresa_id int, movement_type text, quantity numeric);
    CREATE TABLE sales(id uuid, empresa_id int, order_status text, status text, stock_discounted bool);
    CREATE TABLE sale_items(product_id int, empresa_id int, sale_id uuid, quantity numeric);
    INSERT INTO products VALUES (1,1,null,'CAT','A',true),(2,1,'SKU',null,'B',true),
      (3,1,'X',null,'Inactivo',false),(4,2,'Y',null,'Otra empresa',true);
    INSERT INTO stock_movements VALUES (1,1,'entrada_compra',10),(1,1,'salida_venta',2),
      (1,2,'entrada_compra',100),(2,1,'ajuste_negativo',3);
    INSERT INTO sales VALUES ('00000000-0000-0000-0000-000000000001',1,'confirmado',null,false),
      ('00000000-0000-0000-0000-000000000002',1,'entregado',null,true);
    INSERT INTO sale_items VALUES (1,1,'00000000-0000-0000-0000-000000000001',3),
      (1,1,'00000000-0000-0000-0000-000000000002',8);
  `);
  const orders = loadLibrary("orders", {
    "@/lib/order-status": loadLibrary("order-status"),
    "@/lib/db": { queryWithCompanyContext: (company, query, params) => {
      assert.equal(company, 1);
      return db.query(query, params);
    } },
  });
  assert.deepEqual(await orders.listOfferProductOptions(1), [
    { id: "1", code: "CAT", name: "A", available: 5 },
    { id: "2", code: "SKU", name: "B", available: 0 },
  ]);
});
