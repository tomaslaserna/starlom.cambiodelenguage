import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("motor de ventas navigation orders missions, vendors and seller profile", async () => {
  const code = await readFile(new URL("../src/lib/navigation.ts", import.meta.url), "utf8");
  const missions = code.indexOf('href: "/sales-engine", label: "Misiones"');
  const vendors = code.indexOf('href: "/sales-engine/vendors", label: "Vendedores"');
  const profile = code.indexOf('href: "/sales-engine/profile", label: "Perfil de vendedor"');
  assert.ok(missions >= 0 && vendors > missions && profile > vendors);
});

test("race page loads an initial snapshot and administrator edit capability", async () => {
  const code = await readFile(new URL("../src/app/sales-engine/vendors/page.tsx", import.meta.url), "utf8");
  assert.match(code, /getSalesRaceSnapshot/);
  assert.match(code, /sessionCanUseCrm/);
  assert.match(code, /normalizeRole\(session\.role\) === "administrador"/);
  assert.match(code, /SalesRaceLive/);
});
