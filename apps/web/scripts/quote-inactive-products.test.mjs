import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), "utf8");

test("el presupuestador carga productos inactivos sin exponerlos al cargador de pedidos", async () => {
  const [orders, newQuotePage, crmQuotePage, editQuotePage] = await Promise.all([
    read("lib/orders.ts"),
    read("app/quotes/new/page.tsx"),
    read("app/crm/presupuestos/nuevo/page.tsx"),
    read("app/quotes/[id]/edit/page.tsx"),
  ]);

  assert.match(orders, /export async function getQuoteFormData/);
  assert.match(orders, /includeInactiveProducts:\s*true/);
  assert.match(orders, /\$3::boolean OR p\.active = true/);
  assert.match(orders, /p\.active,?/);

  for (const page of [newQuotePage, crmQuotePage, editQuotePage]) {
    assert.match(page, /getQuoteFormData\(session\.companyId/);
  }

  assert.match(orders, /export async function getOrderFormData/);
  assert.doesNotMatch(newQuotePage, /getOrderFormData\(session\.companyId/);
});

test("guardar un presupuesto admite un producto inactivo", async () => {
  const quotes = await read("lib/quotes.ts");
  const detailInsert = quotes.slice(
    quotes.indexOf("async function resolveQuoteProductsFromCatalog"),
    quotes.indexOf("export async function createQuote"),
  );

  assert.ok(detailInsert.length > 0, "debe encontrarse la insercion del detalle del presupuesto");
  assert.doesNotMatch(detailInsert, /p\.active\s*=\s*true/);
});

test("el selector de presupuestos identifica visualmente los productos inactivos", async () => {
  const [fields, searchableSelect] = await Promise.all([
    read("app/quotes/quote-entry-fields.tsx"),
    read("components/ui/searchable-select.tsx"),
  ]);

  assert.match(fields, /inactive:\s*!product\.active/);
  assert.match(searchableSelect, /option\.inactive/);
  assert.match(searchableSelect, />\s*Inactivo\s*</);
});
