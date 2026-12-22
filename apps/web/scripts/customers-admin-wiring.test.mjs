import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const routeAuth = readFileSync(new URL("../src/lib/route-auth.ts", import.meta.url), "utf8");
const customersPage = readFileSync(new URL("../src/app/customers/page.tsx", import.meta.url), "utf8");
const newCustomerPage = readFileSync(new URL("../src/app/customers/new/page.tsx", import.meta.url), "utf8");
const newCustomerForm = readFileSync(new URL("../src/app/customers/new/customer-create-form.tsx", import.meta.url), "utf8");
const vendorsRoute = readFileSync(new URL("../src/app/api/vendors/route.ts", import.meta.url), "utf8");
const customerActions = readFileSync(new URL("../src/app/customers/customer-row-actions.tsx", import.meta.url), "utf8");
const catalogManagement = readFileSync(new URL("../src/lib/catalog-management.ts", import.meta.url), "utf8");

test("el rol jefe tiene clientes.eliminar y vendedor no", () => {
  const jefeBlock = routeAuth.slice(routeAuth.indexOf("jefe:"), routeAuth.indexOf("deposito:"));
  const vendedorBlock = routeAuth.slice(routeAuth.indexOf("vendedor:"), routeAuth.length);
  assert.match(jefeBlock, /"clientes\.eliminar"/);
  assert.doesNotMatch(vendedorBlock, /"clientes\.eliminar"/);
});

test("el CUIT puede repetirse entre distintas sucursales", () => {
  assert.doesNotMatch(catalogManagement, /Ya existe un cliente con ese CUIT\/DNI/);
  assert.doesNotMatch(catalogManagement, /regexp_replace\(COALESCE\(tax_id/);
});

test("alta y edición de clientes usan condiciones fiscales predeterminadas", () => {
  assert.match(customersPage, /FISCAL_CONDITION_OPTIONS\.map/);
  assert.match(customerActions, /FISCAL_CONDITION_OPTIONS\.map/);
  assert.doesNotMatch(customerActions, /<Input[^>]+name="vatCondition"/);
});

test("el alta administrativa usa una pantalla dedicada y conserva la URL anterior", () => {
  assert.match(customersPage, /href=\{crmMode \? "\/crm\/clientes" : `\/customers\/new\?portfolio=\$\{portfolio\}`\}/);
  assert.match(customersPage, /\{canCreateCustomers && crmMode \? \(/);
  assert.match(newCustomerPage, /<CustomerCreateForm/);
  assert.doesNotMatch(newCustomerPage, /listPriceLists/);
  assert.match(newCustomerForm, /fetch\("\/api\/customers"/);
  assert.match(newCustomerForm, /\/api\/pricing\/price-lists/);
  assert.match(newCustomerForm, /\/api\/vendors/);
});

test("quien puede crear clientes puede cargar las opciones de vendedores", () => {
  assert.match(vendorsRoute, /resource:\s*"clientes",\s*action:\s*"crear"/);
  assert.doesNotMatch(vendorsRoute, /resource:\s*"empleados",\s*action:\s*"ver"/);
});
