import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), "utf8");

test("sales engine navigation separates missions and seller profile", async () => {
  const nav = await read("lib/navigation.ts");
  assert.match(nav, /href: "\/sales-engine", label: "Misiones"/);
  assert.match(nav, /href: "\/sales-engine\/profile", label: "Perfil de vendedor"/);
});

test("seller profile shows collectible over generated and the requested KPIs", async () => {
  const page = await read("app/sales-engine/profile/page.tsx");
  assert.match(page, /getVendorProfileDashboard/);
  assert.match(page, /listCommissionSellers/);
  assert.match(page, /Comisión cobrable/);
  assert.match(page, /commission\.available/);
  assert.match(page, /commission\.total/);
  for (const text of ["Clientes cerrados", "Ventas del mes", "Clientes propios", "Clientes asignados", "Clientes a recomprar", "Clientes a cerrar", "Presupuestos vigentes"]) {
    assert.match(page, new RegExp(text));
  }
});

test("commission detail has filters and operational links", async () => {
  const table = await read("app/sales-engine/profile/vendor-commission-table.tsx");
  assert.match(table, /useState/);
  assert.match(table, /Filtrar por cliente o remito/);
  assert.match(table, /\/customers\//);
  assert.match(table, /\/payments\/accounts\//);
  assert.match(table, /\/orders\//);
  assert.match(table, /wa\.me/);
});
