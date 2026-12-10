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
  for (const text of ["Clientes cerrados", "Ventas del mes", "Clientes propios", "Clientes asignados", "Clientes a recomprar", "Clientes con presupuesto", "Presupuestos vigentes"]) {
    assert.match(page, new RegExp(text));
  }
});

test("profile KPI cards lead back to the operational source", async () => {
  const page = await read("app/sales-engine/profile/page.tsx");
  assert.match(page, /href="\/customers"/);
  assert.match(page, /href="#ventas-propias"/);
  assert.match(page, /href="\/sales-engine\?tab=recompra"/);
  assert.match(page, /quoteSourceHref/);
  assert.match(page, /Clientes con presupuesto/);
  assert.match(page, /clientes distintos con presupuesto vigente/i);
  assert.doesNotMatch(page, /aria-label="Ver /);
});

test("own monthly sales are rendered as an operational table", async () => {
  const page = await read("app/sales-engine/profile/page.tsx");
  const table = await read("app/sales-engine/profile/vendor-own-sales-table.tsx").catch(() => "");
  assert.match(page, /VendorOwnSalesTable/);
  assert.match(page, /dashboard\.ownSalesThisMonth/);
  for (const heading of ["Fecha", "Pedido", "Cliente", "Total"]) {
    assert.match(table, new RegExp(heading));
  }
  assert.match(table, /`\/api\/pdfs\/orders\/\$\{row\.saleId\}\/remito`/);
  assert.doesNotMatch(table, /href=\{`\/customers\/\$\{row\.clientId\}`\}/);
  assert.match(table, /Todavía no hay ventas propias entregadas este mes/);
});

test("quotes accepts seller and active filters used by the profile drill-down", async () => {
  const quotes = await read("app/quotes/page.tsx");
  assert.match(quotes, /seller\?: string/);
  assert.match(quotes, /active\?: string/);
  assert.match(quotes, /item\.sellerId === params\.seller/);
  assert.match(quotes, /item\.valid/);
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
