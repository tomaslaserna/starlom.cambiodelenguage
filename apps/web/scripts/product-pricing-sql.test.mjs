import assert from "node:assert/strict";
import { test } from "node:test";
import { priceSqlExpression, dynamicPriceSqlExpression } from "../src/lib/product-pricing-sql.ts";
import { calculateProductProfit } from "../src/lib/product-profit.ts";

test("priceSqlExpression: lista 4 heredada usa Minorista", () => {
  const expr3 = priceSqlExpression("3");
  const expr4 = priceSqlExpression("4");
  assert.match(expr3, /m\.precio_3/);
  assert.match(expr4, /m\.margen_minorista/);
  assert.notEqual(expr4, expr3);
});

test("priceSqlExpression: listas 0, 1, 2 y revendedor siguen usando su propia columna", () => {
  assert.match(priceSqlExpression("0"), /m\.precio_0/);
  assert.match(priceSqlExpression("1"), /m\.precio_1/);
  assert.match(priceSqlExpression("2"), /m\.precio_2/);
  assert.match(priceSqlExpression("rev"), /m\.margen_minorista/);
});

test("calculateProductProfit: informa ganancia y porcentaje sobre costo", () => {
  assert.deepEqual(calculateProductProfit(100, 145), { amount: 45, percentOnCost: 45 });
  assert.deepEqual(calculateProductProfit(80, 60), { amount: -20, percentOnCost: -25 });
  assert.deepEqual(calculateProductProfit(0, 120), { amount: 120, percentOnCost: null });
});

test("OFI conserva el ancla por empresa con cualquier lista; otros rubros mantienen sus listas", async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  try {
    await db.exec("CREATE TABLE margenes(empresa_id integer,codigo text,precio_2 numeric); INSERT INTO margenes VALUES(1,'OFI',1.5),(2,'OFI',1.8);");
    const result = await db.query(`WITH products(empresa_id,category_code,cost) AS (VALUES (1,'OFI',100::numeric),(2,'OFI',100::numeric),(1,'LIM',100::numeric)), lists(multiplicador) AS (VALUES (0.7::numeric),(2::numeric)) SELECT p.empresa_id,p.category_code,selected_margin.multiplicador::text factor,${dynamicPriceSqlExpression('1')}::text price FROM products p CROSS JOIN lists selected_margin ORDER BY p.empresa_id,p.category_code,selected_margin.multiplicador`);
    assert.deepEqual(result.rows.filter(r => r.category_code === 'OFI').map(r => r.price), ['150.00','150.00','180.00','180.00']);
    assert.deepEqual(result.rows.filter(r => r.category_code === 'LIM').map(r => r.price), ['70.00','200.00']);
  } finally { await db.close(); }
});
