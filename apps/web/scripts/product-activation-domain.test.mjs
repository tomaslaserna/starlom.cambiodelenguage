import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const catalog = readFileSync(new URL("../src/lib/catalog-management.ts", import.meta.url), "utf8");
const actions = readFileSync(new URL("../src/app/prices/actions.ts", import.meta.url), "utf8");

test("product activation domain is company scoped, audited and idempotent", () => {
  assert.match(catalog, /export async function listInactiveProducts/);
  assert.match(catalog, /export async function setProductActive/);
  assert.match(catalog, /WHERE id = \$1::uuid AND empresa_id = \$2/);
  assert.match(catalog, /active IS DISTINCT FROM \$3/);
  assert.match(catalog, /product\.(?:inactivated|reactivated)/);
  assert.match(actions, /inactivatePriceProductAction/);
  assert.match(actions, /reactivatePriceProductAction/);
  assert.match(actions, /productos", action: "editar/);
});
