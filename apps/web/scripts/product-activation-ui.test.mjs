import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

test("prices exposes inactive management and product state actions", () => {
  const inactiveUrl = new URL("../src/app/prices/inactive/page.tsx", import.meta.url);
  assert.equal(existsSync(inactiveUrl), true);
  const prices = readFileSync(new URL("../src/app/prices/page.tsx", import.meta.url), "utf8");
  const edit = readFileSync(new URL("../src/app/prices/[id]/edit/page.tsx", import.meta.url), "utf8");
  const inactive = readFileSync(inactiveUrl, "utf8");
  assert.match(prices, /href="\/prices\/inactive"/);
  assert.match(edit, /Dejar inactivo/);
  assert.match(inactive, /<Button[^>]*type="submit"[^>]*>Reactivar<\/Button>/);
  assert.match(inactive, /listInactiveProducts/);
});
