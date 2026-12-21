import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("el presupuesto mantiene producto, cantidad y total visibles sin tabla lateral en celular", () => {
  const quote = read("src/app/quotes/quote-entry-fields.tsx");

  assert.match(quote, /data-quote-line-composer/);
  assert.match(quote, /grid-cols-2/);
  assert.match(quote, /data-mobile-quote-lines/);
  assert.match(quote, /className="grid gap-3 sm:hidden"/);
  assert.match(quote, /className="hidden sm:block"/);
  assert.match(quote, /Cantidad \$\{line\.product\.name\}/);
  assert.match(quote, /Subtotal neto/);
});

test("la carga de pedidos usa el mismo patrón táctil que presupuestos", () => {
  const order = read("src/app/orders/new/order-entry-fields.tsx");

  assert.match(order, /data-order-line-composer/);
  assert.match(order, /data-mobile-order-lines/);
  assert.match(order, /className="grid gap-3 sm:hidden"/);
  assert.match(order, /className="hidden sm:block"/);
});

test("el calendario de inicio tiene mes compacto y agenda legible en celular", () => {
  const calendar = read("src/app/home-month-calendar.tsx");

  assert.match(calendar, /data-mobile-month-grid/);
  assert.match(calendar, /data-mobile-month-agenda/);
  assert.match(calendar, /className="sm:hidden"/);
  assert.match(calendar, /className="hidden overflow-x-auto sm:block"/);
});

test("los selectores de búsqueda nunca superan el ancho del teléfono", () => {
  const select = read("src/components/ui/searchable-select.tsx");

  assert.match(select, /max-w-\[calc\(100vw-2rem\)\]/);
  assert.doesNotMatch(select, /w-full min-w-\[280px\]/);
});

test("el calendario operativo usa controles y métricas adaptados al tacto", () => {
  const calendar = read("src/app/calendar/calendar-workspace.tsx");

  assert.match(calendar, /data-mobile-calendar-metrics/);
  assert.match(calendar, /snap-x/);
  assert.match(calendar, /grid grid-cols-2 gap-2 sm:flex/);
  assert.doesNotMatch(calendar, /min-w-64/);
});

test("las tablas operativas pueden convertirse en fichas móviles sin ancho mínimo", () => {
  const table = read("src/components/ui/data-table.tsx");
  const styles = read("src/app/globals.css");

  assert.match(table, /mobileCards\?: boolean/);
  assert.match(table, /data-mobile-cards/);
  assert.match(styles, /\[data-mobile-cards\]/);
  assert.match(styles, /min-width: 0 !important/);
  assert.match(styles, /content: attr\(data-label\)/);
});

test("pedidos presupuestos clientes y cuentas corrientes usan fichas en celular", () => {
  for (const path of [
    "src/app/orders/page.tsx",
    "src/app/quotes/page.tsx",
    "src/app/customers/page.tsx",
    "src/app/payments/accounts/customer-accounts-table.tsx",
  ]) {
    const source = read(path);
    assert.match(source, /mobileCards/, path);
    assert.match(source, /data-label=/, path);
  }
});

test("los filtros principales tienen acciones táctiles de ancho completo", () => {
  const quotes = read("src/app/quotes/page.tsx");
  const customers = read("src/app/customers/page.tsx");

  assert.match(quotes, /className="w-full lg:w-auto" type="submit">Filtrar/);
  assert.match(customers, /className="w-full lg:w-auto" type="submit">Buscar/);
});
