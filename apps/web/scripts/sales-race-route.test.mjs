import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const route = new URL("../src/app/api/sales-engine/race/route.ts", import.meta.url);

test("race API is CRM-readable, no-store and administrator-only for goal changes", async () => {
  const code = await readFile(route, "utf8");
  assert.match(code, /requireApiSession\(\[CRM_READ_PERMISSION\]\)/);
  assert.match(code, /Cache-Control["']\s*:\s*["']no-store/);
  assert.match(code, /normalizeRole\(session\.role\)\s*!==\s*["']administrador["']/);
  assert.match(code, /Origen invalido|Origen inválido/);
  assert.match(code, /Number\.isFinite/);
  assert.match(code, /updateSalesRaceGoal/);
});
