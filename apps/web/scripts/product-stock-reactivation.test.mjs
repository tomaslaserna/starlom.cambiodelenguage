import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const migrations = new URL("../../../supabase/migrations/", import.meta.url);

test("positive stock intake reactivates inactive products and audits once", () => {
  const names = readdirSync(migrations).filter((name) => name.endsWith("_reactivate_products_on_stock_intake.sql"));
  assert.equal(names.length, 1);
  const sql = readFileSync(new URL(names[0], migrations), "utf8");
  assert.match(sql, /NEW\.movement_type IN \('entrada_compra', 'ajuste_positivo'\)/i);
  assert.match(sql, /UPDATE public\.products/i);
  assert.match(sql, /active = true/i);
  assert.match(sql, /AND active = false/i);
  assert.match(sql, /product\.reactivated/i);
  assert.match(sql, /NEW\.empresa_id/i);
});

test("stock product search can include and label inactive products", () => {
  const inventory = readFileSync(new URL("../src/lib/inventory.ts", import.meta.url), "utf8");
  assert.match(inventory, /includeInactive/);
  assert.match(inventory, /active: boolean/);
});
